// Karaokes en el almacén privado. Los audios van en trozos (Vercel no deja envíos de más de 4,5 MB).
// GET: lista · GET ?id&cual: el audio · PUT ?id&cual&n: sube un trozo · POST {karaoke}: lo apunta en la lista · DELETE ?id
const L = require("./_lib/core");
const B = require("./_lib/privado");
const FILE = "karaokes.json", MAX = 24;
const trozo = (id, cual, n) => `karaokes/${id}/${cual}.${n}`;
const entero = (v, max) => Math.max(0, Math.min(max, parseInt(v, 10) || 0));
module.exports = L.handler(async (req, res) => {
  B.listo();
  const { id, cual } = req.query;
  if (id !== undefined && (!L.safeId(id) || id.length > 40)) throw new L.HttpError(400, "Karaoke no válido.");
  if (cual !== undefined && !["antes", "mejor"].includes(cual)) throw new L.HttpError(400, "Audio no válido.");
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "PUT") {
    const n = parseInt(req.query.n, 10);
    if (!id || !cual || !(n >= 0 && n < MAX) || !Buffer.isBuffer(req.body) || !req.body.length) throw new L.HttpError(400, "Falta el audio.");
    await B.put(trozo(id, cual, n), req.body, { ...B.P, contentType: "application/octet-stream", allowOverwrite: true });
    return { ok: true };
  }
  if (req.method === "POST") {
    const k = (req.body || {}).karaoke || {};
    if (!L.safeId(k.id) || k.id.length > 40 || !entero(k.mejor, MAX)) throw new L.HttpError(400, "Karaoke no válido.");
    const row = {
      id: k.id, nombre: String(k.nombre || "Sin título").trim().slice(0, 200) || "Sin título", estilo: String(k.estilo || "").replace(/[^a-z]/g, "").slice(0, 20),
      dur: Math.round(L.num(k.dur) || 0), antes: entero(k.antes, MAX), mejor: entero(k.mejor, MAX), tipo: /^(audio|video)\/[\w.+-]{1,40}$/.test(k.tipo || "") ? k.tipo : "audio/mpeg", fecha: Date.now(),
    };
    await B.cambiar(FILE, (l) => l.filter((x) => x.id !== row.id).concat(row));
    return { karaoke: row };
  }
  if (req.method === "DELETE") {
    if (!id) throw new L.HttpError(400, "Falta el karaoke.");
    let row = null;
    await B.cambiar(FILE, (l) => { row = l.find((x) => x.id === id) || null; return l.filter((x) => x.id !== id); });
    if (row) {
      const ps = [];
      for (const q of ["antes", "mejor"]) for (let n = 0; n < row[q]; n++) ps.push(trozo(id, q, n));
      await B.del(ps);
    }
    return { ok: true };
  }
  if (req.method !== "GET") throw new L.HttpError(405, "Método no permitido.");
  const { lista } = await B.leer(FILE);
  if (!id) return { karaokes: lista.sort((a, b) => b.fecha - a.fecha) };
  const row = lista.find((x) => x.id === id), q = cual || "mejor";
  if (!row || !row[q]) throw new L.HttpError(404, "No se encuentra ese audio.");
  let abierto = false;
  for (let n = 0; n < row[q]; n++) {
    const r = await B.get(trozo(id, q, n), { ...B.P, useCache: false });
    if (!r || r.statusCode !== 200) { if (abierto) { res.destroy(new Error("Falta un trozo")); return undefined; } throw new L.HttpError(404, "El audio está incompleto."); }
    if (!abierto) { res.setHeader("Content-Type", q === "mejor" ? "audio/mpeg" : row.tipo); res.status(200); abierto = true; }
    for await (const b of r.stream) res.write(b);
  }
  res.end();
  return undefined;
});
