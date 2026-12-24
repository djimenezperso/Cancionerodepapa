// SOLO en la rama de prueba: por qué no vale la clave de OpenAI (sin enseñar la clave).
module.exports = async (req, res) => {
  if (process.env.VERCEL_ENV !== "preview") return res.status(404).end();
  const k = (process.env.OPENAI_API_KEY || "").trim();
  const r = await fetch("https://api.openai.com/v1/models", { headers: { Authorization: `Bearer ${k}` } }); const j = await r.json().catch(() => ({}));
  res.status(200).json({ estado: r.status, codigo: j.error && j.error.code, tipo: j.error && j.error.type, formaCorrecta: /^sk-[\w-]{20,}$/.test(k) });
};
