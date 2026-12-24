/* Cancionero de Papá — mejora el sonido de un karaoke, en el propio aparato.
   Escucha la pista, la compara con el equilibrio de una canción bien mezclada y corrige solo lo que le falta:
   graves, medios y agudos, anchura, golpes de volumen y volumen final sin saturar. */
"use strict";
var DB = function (x) { return 10 * Math.log10(x + 1e-20); };
// reparto por octavas de una mezcla pop equilibrada (dB, relativo)
var CENTROS = [62, 125, 250, 500, 1000, 2000, 4000, 8000, 13500];
var IDEAL = [0, -0.5, -3, -5, -6.5, -8.5, -11.5, -15.5, -21];
var ESTILOS = {
  natural: [0, 0, 0, 0, 0, 0, 0, 0, 0],
  cuerpo: [2.5, 3, 1.5, 0, 0, 0, 0, 0, 0],
  brillo: [0, 0, -1.5, -0.5, 0, 1, 1.5, 0.5, -1],
  cantar: [0.5, 0.5, 0, -1, -2.5, -3.5, -2, 0, 0.5]
};

function coef(tipo, f, g, Q, sr) { // filtros RBJ
  var A = Math.pow(10, g / 40), w = 2 * Math.PI * Math.min(f, sr * 0.45) / sr, c = Math.cos(w), s = Math.sin(w), al = s / (2 * Q), q = 2 * Math.sqrt(A) * al, b0, b1, b2, a0, a1, a2;
  if (tipo === "pico") { b0 = 1 + al * A; b1 = -2 * c; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * c; a2 = 1 - al / A; }
  else if (tipo === "graves") { b0 = A * (A + 1 - (A - 1) * c + q); b1 = 2 * A * (A - 1 - (A + 1) * c); b2 = A * (A + 1 - (A - 1) * c - q); a0 = A + 1 + (A - 1) * c + q; a1 = -2 * (A - 1 + (A + 1) * c); a2 = A + 1 + (A - 1) * c - q; }
  else if (tipo === "agudos") { b0 = A * (A + 1 + (A - 1) * c + q); b1 = -2 * A * (A - 1 + (A + 1) * c); b2 = A * (A + 1 + (A - 1) * c - q); a0 = A + 1 - (A - 1) * c + q; a1 = 2 * (A - 1 - (A + 1) * c); a2 = A + 1 - (A - 1) * c - q; }
  else { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = b0; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; } // paso alto
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}
function filtra(x, k) { // en el sitio
  var b0 = k[0], b1 = k[1], b2 = k[2], a1 = k[3], a2 = k[4], z1 = 0, z2 = 0;
  for (var i = 0, n = x.length; i < n; i++) { var v = x[i], y = b0 * v + z1; z1 = b1 * v - a1 * y + z2; z2 = b2 * v - a2 * y; x[i] = y; }
}
// volumen percibido (LUFS, ITU-R BS.1770, con sus dos puertas)
function lufs(L, R, sr) {
  var paso = Math.round(sr * 0.1), nb = Math.floor(L.length / paso), e = new Float64Array(nb);
  [L, R].forEach(function (x) {
    var y = x.slice(); filtra(y, coef("agudos", 1500, 4, 0.7071, sr)); filtra(y, coef("alto", 38, 0, 0.5, sr));
    for (var b = 0; b < nb; b++) { var s = 0; for (var i = b * paso, f = i + paso; i < f; i++) s += y[i] * y[i]; e[b] += s / paso; }
  });
  var bl = []; for (var i = 0; i + 3 < nb; i++) bl.push((e[i] + e[i + 1] + e[i + 2] + e[i + 3]) / 4);
  function media(min) { var s = 0, n = 0; bl.forEach(function (v) { if (-0.691 + DB(v) > min) { s += v; n++; } }); return n ? -0.691 + DB(s / n) : -99; }
  var m = media(-70); return m < -90 ? m : media(m - 10);
}
function fft(re, im) {
  var n = re.length, i, j = 0, t;
  for (i = 1; i < n; i++) { var b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (var s = 2; s <= n; s <<= 1) {
    var h = s >> 1, a = -2 * Math.PI / s, cw = Math.cos(a), sw = Math.sin(a);
    for (i = 0; i < n; i += s) { var wr = 1, wi = 0; for (var k = 0; k < h; k++) { var p = i + k, q = p + h, xr = re[q] * wr - im[q] * wi, xi = re[q] * wi + im[q] * wr; re[q] = re[p] - xr; im[q] = im[p] - xi; re[p] += xr; im[p] += xi; t = wr * cw - wi * sw; wi = wr * sw + wi * cw; wr = t; } }
  }
}
function octavas(L, R, sr) { // energía media de cada octava, en dB
  var N = 4096, cuantos = Math.min(700, Math.floor(L.length / N)), salto = Math.floor((L.length - N) / Math.max(1, cuantos)), pot = new Float64Array(N / 2), re = new Float64Array(N), im = new Float64Array(N), i;
  for (var c = 0; c < cuantos; c++) {
    var o = c * salto;
    for (i = 0; i < N; i++) { var w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N); re[i] = L[o + i] * w; im[i] = R[o + i] * w; } // los dos canales de una vez
    fft(re, im);
    for (i = 1; i < N / 2; i++) pot[i] += (re[i] * re[i] + im[i] * im[i] + re[N - i] * re[N - i] + im[N - i] * im[N - i]) / 2;
  }
  return CENTROS.map(function (f, ix) {
    var a = f / Math.SQRT2, b = ix === CENTROS.length - 1 ? 16500 : f * Math.SQRT2, s = 0; if (ix === CENTROS.length - 1) a = 11314;
    for (i = Math.ceil(a * N / sr); i < b * N / sr && i < N / 2; i++) s += pot[i];
    return DB(s / Math.max(1, cuantos));
  });
}
function correccion(oct) {
  var ref = 0, i; for (i = 1; i < 7; i++) ref += (oct[i] - IDEAL[i]) / 6; // el nivel general, sin los extremos
  return oct.map(function (v, ix) {
    var falta = IDEAL[ix] - (v - ref);
    if (falta > 18) return 0; // ahí no hay nada grabado: subirlo solo trae ruido
    return Math.max(-5, Math.min(ix > 6 ? 2 : 4, falta * 0.6));
  });
}
// chasquidos de disco viejo: golpes de menos de 1 ms que destacan mucho de lo que tienen al lado
function chasquidos(x, sr) {
  var n = x.length, h = x.slice(), k = coef("alto", 2500, 0, 0.7071, sr), i, c = 0; filtra(h, k); h.reverse(); filtra(h, k); h.reverse();
  var ac = new Float64Array(n + 1); for (i = 0; i < n; i++) ac[i + 1] = ac[i] + Math.abs(h[i]);
  var a = Math.round(sr * 0.0011), b = Math.round(sr * 0.006), w = Math.round(sr * 0.0009);
  for (i = b; i < n - b; i++) {
    var v = Math.abs(h[i]); if (v < 0.0015) continue;
    var antes = (ac[i - a] - ac[i - b]) / (b - a), desp = (ac[i + b] - ac[i + a]) / (b - a);
    if (v < 5.5 * Math.max(antes, desp)) continue;
    var pk = i; for (var j = i; j < i + w; j++) if (Math.abs(h[j]) > Math.abs(h[pk])) pk = j;
    for (j = pk - w; j <= pk + w; j++) { var t = Math.abs(j - pk) / w, g = t < 0.6 ? 1 : 0.5 + 0.5 * Math.cos(Math.PI * (t - 0.6) / 0.4); x[j] -= h[j] * g * 0.95; }
    i = pk + a; c++;
  }
  return c;
}
// soplido: aprende el ruido de fondo de los momentos más callados y lo baja, sin dejar huecos raros
function soplido(L, R, sr) {
  var N = 2048, H = 512, B = N / 2 + 1, n = L.length, nf = Math.floor((n - N) / H), i, f, b, c; if (nf < 100) return 0;
  var win = new Float64Array(N); for (i = 0; i < N; i++) win[i] = Math.sqrt(0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
  var re = new Float64Array(N), im = new Float64Array(N), P = [new Float64Array(B), new Float64Array(B)];
  function abre(f) { var o = f * H; for (i = 0; i < N; i++) { re[i] = L[o + i] * win[i]; im[i] = R[o + i] * win[i]; } fft(re, im); }
  function canal(b, c, q) { var m = (N - b) % N; if (c === 0) { q[0] = (re[b] + re[m]) / 2; q[1] = (im[b] - im[m]) / 2; } else { q[0] = (im[b] + im[m]) / 2; q[1] = (re[m] - re[b]) / 2; } }
  var cada = Math.max(1, Math.floor(nf / 1500)), muestras = [], q = [0, 0], sum = 0;
  for (f = 0; f + 3 < nf; f += cada) { // media de 4 ventanas para que la medida no baile
    var v = [new Float32Array(B), new Float32Array(B)], e = 0;
    for (var z = 0; z < 4; z++) { abre(f + z); for (c = 0; c < 2; c++) for (b = 0; b < B; b++) { canal(b, c, q); var p = (q[0] * q[0] + q[1] * q[1]) / 4; v[c][b] += p; e += p; } }
    if (e > 1e-4) muestras.push(v);
  }
  if (muestras.length < 40) return 0;
  var ruido = [0, 1].map(function (c) { var r = new Float64Array(B); for (var b = 0; b < B; b++) { var t = new Float32Array(muestras.length); for (var i = 0; i < t.length; i++) t[i] = muestras[i][c][b]; t.sort(); r[b] = t[Math.floor(t.length * 0.06)] * 2; } return r; });
  muestras = null;
  var oL = new Float32Array(n), oR = new Float32Array(n), G = [new Float64Array(B).fill(1), new Float64Array(B).fill(1)], T = new Float64Array(B), SU = [new Float64Array(B), new Float64Array(B)], Z = [new Float64Array(2 * B), new Float64Array(2 * B)], tot = 0;
  for (f = 0; f <= nf; f++) {
    abre(f);
    for (c = 0; c < 2; c++) {
      var g = G[c], su = SU[c], zc = Z[c];
      for (b = 0; b < B; b++) { canal(b, c, q); zc[2 * b] = q[0]; zc[2 * b + 1] = q[1]; var pw = q[0] * q[0] + q[1] * q[1]; su[b] = pw > su[b] ? pw : 0.7 * su[b] + 0.3 * pw; var ob = Math.max(0.2, 1 - 1.6 * ruido[c][b] / (su[b] + 1e-15)); T[b] = ob; }
      for (b = 0; b < B; b++) { var s3 = (T[b > 1 ? b - 2 : 0] + T[b > 0 ? b - 1 : 0] + 2 * T[b] + T[b < B - 1 ? b + 1 : b] + T[b < B - 2 ? b + 2 : b]) / 6; g[b] = s3 > g[b] ? 0.35 * g[b] + 0.65 * s3 : 0.8 * g[b] + 0.2 * s3; tot += g[b]; }
    }
    for (b = 0; b < B; b++) { // rehace la señal compleja izquierda + i·derecha
      var a0 = Z[0][2 * b] * G[0][b], a1 = Z[0][2 * b + 1] * G[0][b], b0 = Z[1][2 * b] * G[1][b], b1 = Z[1][2 * b + 1] * G[1][b], m = (N - b) % N;
      re[b] = a0 - b1; im[b] = a1 + b0; re[m] = a0 + b1; im[m] = -a1 + b0;
    }
    for (i = 0; i < N; i++) im[i] = -im[i]; fft(re, im); // inversa
    var o = f * H; for (i = 0; i < N; i++) { var w2 = win[i] / N / 2; oL[o + i] += re[i] * w2; oR[o + i] -= im[i] * w2; }
  }
  var fin = nf * H; for (i = N; i < fin; i++) { L[i] = oL[i]; R[i] = oR[i]; }
  return 1 - tot / ((nf + 1) * 2 * B);
}
function nivela(L, R, sr, notas) { // sube poco a poco las partes muy bajitas (y baja algo las muy fuertes)
  var paso = Math.round(sr / 2), nb = Math.floor(L.length / paso), e = [], i, b;
  for (b = 0; b < nb; b++) { var s = 0; for (i = b * paso; i < (b + 1) * paso; i++) s += L[i] * L[i] + R[i] * R[i]; e.push(s / paso); }
  if (nb < 20) return;
  var niv = e.map(function (_, k) { var s = 0, c = 0; for (var j = Math.max(0, k - 6); j <= Math.min(nb - 1, k + 6); j++) { s += e[j]; c++; } return DB(s / c); });
  var med = niv.slice().sort(function (x, y) { return x - y; })[Math.floor(nb * 0.6)];
  var g = niv.map(function (v) { return v < med - 25 ? 0 : Math.max(-1.5, Math.min(4, (med - v) * 0.5)); });
  g = g.map(function (_, k) { var s = 0, c = 0; for (var j = Math.max(0, k - 4); j <= Math.min(nb - 1, k + 4); j++) { s += g[j]; c++; } return s / c; });
  if (g.filter(function (v) { return v > 2; }).length > nb * 0.08) notas.push("Había partes muy bajitas: ahora se oyen mejor");
  for (i = 0; i < L.length; i++) { var x = Math.max(0, Math.min(nb - 1.001, i / paso - 0.5)), k = Math.floor(x), k2 = Math.exp((g[k] + (g[k + 1] - g[k]) * (x - k)) * 0.1151292546); L[i] *= k2; R[i] *= k2; }
}
function mejorar(L, R, sr, estilo, avance) {
  var n = L.length, i, a = avance || function () {}, notas = [];
  L = L.slice(); R = R.slice();
  a(0.05);
  var vol0 = lufs(L, R, sr); if (vol0 < -65) throw new Error("Este audio no tiene sonido.");
  a(0.08);
  var cl = chasquidos(L, sr) + chasquidos(R, sr); if (cl / (n / sr / 60) > 25) { chasquidos(L, sr); chasquidos(R, sr); }
  var minuto = cl / (n / sr / 60); a(0.12);
  var sop = soplido(L, R, sr); a(0.2);
  if (minuto > 25) notas.push("Tenía chasquidos de grabación vieja: ahora hay menos");
  if (sop > 0.12) notas.push("Tenía soplido de fondo: ahora hay menos");
  // mezclas antiguas con cada instrumento por un solo lado: se acercan al centro, sin llegar a mono
  var cM = 0, cS = 0; for (i = 0; i < n; i += 3) { var cm = L[i] + R[i], cs = L[i] - R[i]; cM += cm * cm; cS += cs * cs; }
  var partida = DB(cS) - DB(cM) > -4;
  if (partida) { for (i = 0; i < n; i++) { var mm = (L[i] + R[i]) / 2, ss = (L[i] - R[i]) * 0.225; L[i] = mm + ss; R[i] = mm - ss; } notas.push("Cada instrumento sonaba por un solo lado: ahora se juntan más en el centro"); }
  nivela(L, R, sr, notas);
  var alto = coef("alto", 28, 0, 0.7071, sr); filtra(L, alto); filtra(R, alto); // quita ruido subsónico y continua
  var corr = correccion(octavas(L, R, sr)), ex = ESTILOS[estilo] || ESTILOS.natural;
  a(0.3);
  corr.forEach(function (g, ix) {
    var t = g + ex[ix]; if (Math.abs(t) < 0.3) return;
    var k = coef(ix === 0 ? "graves" : ix === 8 ? "agudos" : "pico", ix === 0 ? 85 : ix === 8 ? 11000 : CENTROS[ix], t, ix === 0 || ix === 8 ? 0.7071 : 1.3, sr);
    filtra(L, k); filtra(R, k); a(0.3 + 0.25 * (ix + 1) / 9);
  });
  var gr = (corr[0] + corr[1]) / 2, me = (corr[2] + corr[3]) / 2, ag = (corr[6] + corr[7]) / 2;
  if (gr > 1.2) notas.push("Le faltaban graves"); else if (gr < -1.2) notas.push("Tenía demasiados graves");
  if (me < -1.2) notas.push("Sonaba algo apagada por el centro");
  if (ag > 1.2) notas.push("Le faltaba claridad en los agudos"); else if (ag < -1.2) notas.push("Los agudos molestaban un poco");
  // anchura: los karaokes en mono se abren; los demás, un pelín. Los graves se quedan en el centro.
  var eM = 0, eS = 0; for (i = 0; i < n; i += 3) { var m0 = L[i] + R[i], s0 = L[i] - R[i]; eM += m0 * m0; eS += s0 * s0; }
  var lado = new Float32Array(n), mono = DB(eS) - DB(eM) < -28;
  if (mono) { var ret = Math.round(sr * 0.011); for (i = ret; i < n; i++) lado[i] = 0.3 * (L[i - ret] + R[i - ret]) / 2; notas.push("Estaba en mono: ahora se abre a los dos lados"); }
  else if (DB(eS) - DB(eM) < -8) for (i = 0; i < n; i++) lado[i] = 0.18 * (L[i] - R[i]) / 2;
  var hp = coef("alto", 220, 0, 0.7071, sr); filtra(lado, hp);
  for (i = 0; i < n; i++) { L[i] += lado[i]; R[i] -= lado[i]; }
  lado = null; a(0.62);
  // iguala los golpes de volumen con suavidad
  var v1 = lufs(L, R, sr), pre = Math.pow(10, (-16 - v1) / 20), env = 0, g = 0, cR = Math.exp(-1 / (sr * 0.06)), cA = Math.exp(-1 / (sr * 0.035)), cS = Math.exp(-1 / (sr * 0.25));
  for (i = 0; i < n; i++) {
    var l = L[i] * pre, r = R[i] * pre; env = cR * env + (1 - cR) * (l * l + r * r) / 2;
    var over = env > 1e-7 ? DB(env) + 17 : -60, quiere = over > 4 ? -over * 0.36 : over > -4 ? -0.36 * (over + 4) * (over + 4) / 16 : 0;
    var c = quiere < g ? cA : cS; g = c * g + (1 - c) * quiere;
    var k2 = Math.exp(g * 0.1151292546); L[i] = l * k2; R[i] = r * k2;
  }
  a(0.8);
  // volumen final parejo entre canciones; si ya venía fuerte se respeta, y nunca se aplasta más de 3 dB (5 si ya venía apretada)
  var meta = Math.max(-14, Math.min(-11, vol0)), v2 = lufs(L, R, sr), pico = 0; for (i = 0; i < n; i++) { var ab = Math.max(Math.abs(L[i]), Math.abs(R[i])); if (ab > pico) pico = ab; }
  var gan = Math.min(Math.pow(10, (meta - v2) / 20), Math.pow(10, (vol0 > -13 ? 4 : 2) / 20) / pico);
  a(0.9);
  // limitador: mira 5 ms por delante para no recortar
  var techo = Math.pow(10, -1 / 20), D = Math.round(sr * 0.005), dq = new Int32Array(n), h = 0, tl = 0, red = new Float32Array(n), rel = Math.exp(-1 / (sr * 0.12)), cur = 1;
  for (i = 0; i < n; i++) { var pk = Math.max(Math.abs(L[i]), Math.abs(R[i])) * gan; red[i] = pk > techo ? techo / pk : 1; }
  var suma = 0, buf = new Float64Array(D).fill(1), bi = 0; suma = D;
  for (i = 0; i < n + D; i++) {
    if (i < n) { while (tl > h && red[dq[tl - 1]] >= red[i]) tl--; dq[tl++] = i; }
    while (h < tl && dq[h] < i - D) h++;
    var min = h < tl ? red[dq[h]] : 1; cur = min < cur ? min : 1 - (1 - cur) * rel; if (cur > min) cur = min;
    suma += cur - buf[bi]; buf[bi] = cur; bi = (bi + 1) % D;
    var j = i - D; if (j >= 0) { var q = gan * suma / D; L[j] = Math.max(-techo, Math.min(techo, L[j] * q)); R[j] = Math.max(-techo, Math.min(techo, R[j] * q)); }
  }
  var vol1 = lufs(L, R, sr);
  if (vol1 - vol0 > 1.5) notas.unshift("Sonaba bajita: ahora tiene más volumen");
  a(1);
  return { L: L, R: R, notas: notas, antes: vol0, ahora: vol1 };
}
if (typeof module !== "undefined") module.exports = { mejorar: mejorar, lufs: lufs, octavas: octavas, correccion: correccion, IDEAL: IDEAL };
else self.onmessage = function (ev) {
  var d = ev.data;
  try {
    var r = mejorar(d.L, d.R, d.sr, d.estilo, function (f) { self.postMessage({ id: d.id, avance: f }); });
    self.postMessage({ id: d.id, ok: r }, [r.L.buffer, r.R.buffer]);
  } catch (e) { self.postMessage({ id: d.id, error: e.message || String(e) }); }
};
