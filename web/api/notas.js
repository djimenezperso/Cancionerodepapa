// Notas personales: GET las trae todas · POST {nota} guarda una (o la borra si lleva borrada:true).
const L = require("./_lib/core");
const B = require("./_lib/privado");
const FILE = "notas.json";
module.exports = L.handler(async (req, res, c) => {
  L.soloPrincipal(req, c);
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "GET") return { notas: (await B.leer(FILE)).lista };
  if (req.method !== "POST") throw new L.HttpError(405, "Método no permitido.");
  const n = (req.body || {}).nota || {};
  if (!L.safeId(n.id) || n.id.length > 40) throw new L.HttpError(400, "Nota no válida.");
  const cambiada = Number(n.cambiada) || Date.now();
  if (!n.borrada && !String(n.texto || "").trim()) throw new L.HttpError(400, "La nota está vacía.");
  await B.cambiar(FILE, (lista) => {
    const antes = lista.find((x) => x.id === n.id);
    if (antes && antes.cambiada > cambiada) return lista; // ya hay una versión más nueva
    const resto = lista.filter((x) => x.id !== n.id);
    if (n.borrada) return resto;
    return resto.concat({
      id: n.id, tipo: n.tipo === "musica" ? "musica" : "otras", texto: String(n.texto).slice(0, 20000),
      fijada: !!n.fijada, creada: Number(n.creada) || cambiada, cambiada,
    });
  });
  return { ok: true };
});
