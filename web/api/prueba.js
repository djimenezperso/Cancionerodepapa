// SOLO en la rama de prueba: guarda, lee y borra datos de mentira en el almacén real.
const { Writable } = require("stream");
const llama = (fn, method, query, body) => new Promise((ok) => {
  const ch = [], h = {}; const res = new Writable({ write(c, e, cb) { ch.push(Buffer.from(c)); cb(); } });
  res.statusCode = 200; res.headersSent = false; res.setHeader = (k, v) => { h[k] = v; }; res.status = (s) => { res.statusCode = s; return res; };
  res.json = (j) => { res.headersSent = true; ok({ s: res.statusCode, j }); }; res.on("finish", () => ok({ s: res.statusCode, b: Buffer.concat(ch), h }));
  fn({ method, query: query || {}, body, headers: { "x-clave": encodeURIComponent(process.env.APP_PASSWORD) } }, res);
});
module.exports = async (req, res) => {
  if (process.env.VERCEL_ENV !== "preview") return res.status(404).end();
  const N = require("./notas"), K = require("./karaoke"), out = {}, t = Date.now();
  const nota = (i, x) => ({ nota: { id: "prueba" + i, tipo: "musica", texto: "nota " + i, creada: t, cambiada: t, ...x } });
  out.vacio = await llama(N, "GET");
  out.aLaVez = (await Promise.all([1, 2, 3].map((i) => llama(N, "POST", {}, nota(i))))).map((r) => [r.s, r.j]);
  out.leidas = (await llama(N, "GET")).j;
  for (const i of [1, 2, 3]) await llama(N, "POST", {}, nota(i, { borrada: true, cambiada: t + 1 }));
  out.trasBorrar = (await llama(N, "GET")).j;
  const a = Buffer.alloc(3500000, 7), b = Buffer.alloc(1234, 9), id = "prueba" + t.toString(36);
  out.sube = [await llama(K, "PUT", { id, cual: "mejor", n: "0" }, a), await llama(K, "PUT", { id, cual: "mejor", n: "1" }, b)];
  out.apunta = await llama(K, "POST", {}, { karaoke: { id, nombre: "Prueba", mejor: 2, antes: 0, dur: 1 } });
  const r = await llama(K, "GET", { id, cual: "mejor" }); out.audio = [r.s, r.b ? r.b.length : r.j, r.b ? r.b.equals(Buffer.concat([a, b])) : null, r.h];
  out.borra = await llama(K, "DELETE", { id }); out.lista = (await llama(K, "GET")).j; out.ms = Date.now() - t;
  res.status(200).json(out);
};
