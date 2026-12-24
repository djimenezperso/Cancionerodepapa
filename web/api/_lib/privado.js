// Almacén privado (Vercel Blob): notas y karaokes. No va a GitHub, porque ese repositorio es público.
const { put, get, del, BlobPreconditionFailedError } = require("@vercel/blob");
const { HttpError } = require("./core");
const P = { access: "private" };

function listo() {
  if (!process.env.BLOB_STORE_ID && !process.env.BLOB_READ_WRITE_TOKEN) throw new HttpError(500, "Falta conectar el almacén privado (Blob) en Vercel.");
}
async function leer(path) { // { lista, etag }
  listo();
  const r = await get(path, { ...P, useCache: false });
  if (!r || r.statusCode !== 200) return { lista: [], etag: null };
  return { lista: JSON.parse(await new Response(r.stream).text()), etag: r.blob.etag };
}
// lee, cambia y guarda; si otro móvil ha guardado entre medias, vuelve a empezar
async function cambiar(path, fn) {
  for (let i = 0; i < 6; i++) {
    const { lista, etag } = await leer(path);
    const nueva = fn(lista);
    try {
      await put(path, JSON.stringify(nueva), { ...P, contentType: "application/json", cacheControlMaxAge: 60, ...(etag ? { ifMatch: etag, allowOverwrite: true } : {}) });
      return nueva;
    } catch (e) {
      const choque = e instanceof BlobPreconditionFailedError || (!etag && /already exists/i.test(e.message || ""));
      if (!choque) throw e;
      await new Promise((ok) => setTimeout(ok, 120 * (i + 1) + Math.random() * 120));
    }
  }
  throw new HttpError(503, "Se está guardando otra cosa a la vez. Prueba otra vez.");
}
module.exports = { P, put, get, del, leer, cambiar, listo };
