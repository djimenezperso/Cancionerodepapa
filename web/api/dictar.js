// Notas habladas: POST ?tipo=audio/… con el audio en bruto → { texto }. El audio no se guarda.
const L = require("./_lib/core");
const EXT = { "audio/webm": "webm", "audio/mp4": "mp4", "audio/ogg": "ogg", "audio/mpeg": "mp3", "audio/wav": "wav" };
module.exports = L.handler(async (req, res, c) => {
  L.soloPrincipal(req, c);
  if (req.method !== "POST") throw new L.HttpError(405, "Método no permitido.");
  if (!c.openai) throw new L.HttpError(500, "Falta OPENAI_API_KEY en Vercel.");
  if (!Buffer.isBuffer(req.body) || req.body.length < 500) throw new L.HttpError(400, "No ha llegado la grabación.");
  const tipo = EXT[req.query.tipo] ? req.query.tipo : "audio/webm";
  const f = new FormData();
  f.append("file", new Blob([req.body], { type: tipo }), "nota." + EXT[tipo]);
  f.append("model", process.env.DICTADO_MODEL || "gpt-4o-mini-transcribe");
  f.append("language", "es");
  const r = await fetch("https://api.openai.com/v1/audio/transcriptions", { method: "POST", headers: { Authorization: `Bearer ${c.openai}` }, body: f });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new L.HttpError(502, r.status === 429 ? "OpenAI dice que no hay saldo o que se ha llegado al límite." : r.status === 401 ? "La clave de OpenAI no es válida." : "No se ha podido pasar a texto (" + r.status + ").");
  res.setHeader("Cache-Control", "no-store");
  return { texto: String(j.text || "").trim() };
});
