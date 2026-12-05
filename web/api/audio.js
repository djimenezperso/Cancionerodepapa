// Audios de una canción (mp3 sacados en «Desde un audio»), guardados en la rama «datos».
// POST {data(base64), base, kind}: guarda uno · GET: dirección pública para escucharlos.
const L = require("./_lib/core");
module.exports = L.handler(async (req, res, c) => {
  if (req.method === "POST") {
    const { data, base, kind } = req.body || {};
    if (!data) throw new L.HttpError(400, "Falta el audio.");
    const k = String(kind || "pista").replace(/[^a-z]/g, "").slice(0, 12) || "pista";
    const path = `songs/audio/${L.slug(base || "cancion")}-${L.rid()}-${k}.mp3`;
    await L.putFile(c, path, Buffer.from(String(data).replace(/^data:[^,]+,/, ""), "base64"), `Audio ${path}`);
    return { path };
  }
  return { base: `https://raw.githubusercontent.com/${c.repo}/${L.BRANCH}/` };
});
