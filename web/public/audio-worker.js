/* Cancionero de Papá — trabajo pesado del audio, fuera de la pantalla:
   separar voz y música (modelo MDX-Net con onnxruntime-web), cambiar el tono
   y sacar las notas de la voz. Todo en el aparato, sin servidor. */
var ORT_URL = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/";
var MODEL_URL = "/modelos/voz-musica.onnx";

// ------------------------------------------------------------ FFT
var fftCache = {};
function fftPlan(n) { // radix-2, n potencia de 2
  if (fftCache[n]) return fftCache[n];
  var rev = new Uint32Array(n), bits = Math.round(Math.log2(n));
  for (var i = 0; i < n; i++) { var r = 0, x = i; for (var b = 0; b < bits; b++) { r = (r << 1) | (x & 1); x >>= 1; } rev[i] = r; }
  var cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
  for (var k = 0; k < n / 2; k++) { cos[k] = Math.cos(2 * Math.PI * k / n); sin[k] = -Math.sin(2 * Math.PI * k / n); }
  return (fftCache[n] = { rev: rev, cos: cos, sin: sin });
}
function fft2(re, im, inv) { // en el sitio
  var n = re.length, p = fftPlan(n), rev = p.rev, i, j, t;
  for (i = 0; i < n; i++) { j = rev[i]; if (j > i) { t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  var sg = inv ? -1 : 1;
  for (var size = 2; size <= n; size <<= 1) {
    var half = size >> 1, step = n / size;
    for (var s = 0; s < n; s += size) {
      for (var k = 0; k < half; k++) {
        var wr = p.cos[k * step], wi = sg * p.sin[k * step], a = s + k, b2 = a + half;
        var xr = re[b2] * wr - im[b2] * wi, xi = re[b2] * wi + im[b2] * wr;
        re[b2] = re[a] - xr; im[b2] = im[a] - xi; re[a] += xr; im[a] += xi;
      }
    }
  }
}
// FFT de 6144 = 3 × 2048
var F3 = { n: 6144, m: 2048 };
(function () {
  var n = F3.n; F3.wr = new Float64Array(n); F3.wi = new Float64Array(n);
  for (var k = 0; k < n; k++) { F3.wr[k] = Math.cos(2 * Math.PI * k / n); F3.wi[k] = -Math.sin(2 * Math.PI * k / n); }
  F3.br = [0, 1, 2].map(function () { return new Float64Array(F3.m); });
  F3.bi = [0, 1, 2].map(function () { return new Float64Array(F3.m); });
})();
function fft6144(re, im, inv) { // devuelve en re, im (longitud 6144)
  var m = F3.m, n = F3.n, r, j, k, sg = inv ? -1 : 1;
  for (r = 0; r < 3; r++) { var br = F3.br[r], bi = F3.bi[r]; for (j = 0; j < m; j++) { br[j] = re[3 * j + r]; bi[j] = im[3 * j + r]; } fft2(br, bi, inv); }
  for (k = 0; k < n; k++) {
    var kk = k % m, sr = 0, si = 0;
    for (r = 0; r < 3; r++) {
      var idx = (r * k) % n, wr = F3.wr[idx], wi = sg * F3.wi[idx], ar = F3.br[r][kk], ai = F3.bi[r][kk];
      sr += ar * wr - ai * wi; si += ar * wi + ai * wr;
    }
    re[k] = sr; im[k] = si;
  }
}

// ------------------------------------------------------------ separación (MDX-Net)
var N_FFT = 6144, HOP = 1024, DIM_F = 3072, DIM_T = 256, N_BINS = N_FFT / 2 + 1;
var CHUNK = HOP * (DIM_T - 1), TRIM = N_FFT / 2, GEN = CHUNK - 2 * TRIM;
var WIN = new Float64Array(N_FFT);
for (var wi0 = 0; wi0 < N_FFT; wi0++) WIN[wi0] = 0.5 - 0.5 * Math.cos(2 * Math.PI * wi0 / N_FFT);

// x: Float32Array(CHUNK) de un canal → re/im [N_BINS][DIM_T] (sólo los DIM_F primeros) en out (Float32Array 2*DIM_F*DIM_T, re luego im)
function stftChunk(x, outRe, outIm) {
  var pad = N_FFT / 2, L = x.length, re = new Float64Array(N_FFT), im = new Float64Array(N_FFT);
  for (var t = 0; t < DIM_T; t++) {
    var s0 = t * HOP - pad;
    for (var i = 0; i < N_FFT; i++) {
      var p = s0 + i; // reflejo como torch (center=True, reflect)
      if (p < 0) p = -p; else if (p >= L) p = 2 * (L - 1) - p;
      re[i] = x[p] * WIN[i]; im[i] = 0;
    }
    fft6144(re, im, false);
    for (var f = 0; f < DIM_F; f++) { outRe[f * DIM_T + t] = re[f]; outIm[f * DIM_T + t] = im[f]; }
  }
}
// spec re/im [DIM_F][DIM_T] → señal (CHUNK), los bins por encima de DIM_F a cero
var WSUM = null;
function istftChunk(sRe, sIm) {
  var Lfull = N_FFT + HOP * (DIM_T - 1), out = new Float64Array(Lfull);
  if (!WSUM) { WSUM = new Float64Array(Lfull); for (var t0 = 0; t0 < DIM_T; t0++) for (var i0 = 0; i0 < N_FFT; i0++) WSUM[t0 * HOP + i0] += WIN[i0] * WIN[i0]; }
  var re = new Float64Array(N_FFT), im = new Float64Array(N_FFT);
  for (var t = 0; t < DIM_T; t++) {
    re.fill(0); im.fill(0);
    for (var f = 0; f < DIM_F; f++) { re[f] = sRe[f * DIM_T + t]; im[f] = sIm[f * DIM_T + t]; }
    for (var g = 1; g < N_FFT / 2; g++) { re[N_FFT - g] = re[g]; im[N_FFT - g] = -im[g]; }
    im[0] = 0; im[N_FFT / 2] = 0;
    fft6144(re, im, true);
    for (var i = 0; i < N_FFT; i++) out[t * HOP + i] += re[i] / N_FFT * WIN[i];
  }
  var res = new Float32Array(CHUNK);
  for (var j = 0; j < CHUNK; j++) { var w = WSUM[j + N_FFT / 2]; res[j] = out[j + N_FFT / 2] / (w > 1e-8 ? w : 1e-8); }
  return res;
}

var session = null, ortLoaded = false, modelBuf = null, sessionEp = "";
function cachedFetch(url, onProgress) {
  var cacheP = (self.caches ? caches.open("cdp-modelos") : Promise.resolve(null)).catch(function () { return null; });
  return cacheP.then(function (cache) {
    return (cache ? cache.match(url) : Promise.resolve(null)).then(function (hit) {
      if (hit) return hit.arrayBuffer();
      return fetch(url).then(function (r) {
        if (!r.ok) throw new Error("No se ha podido bajar el modelo (" + r.status + ").");
        var total = +r.headers.get("content-length") || 0, got = 0, parts = [], rd = r.body.getReader();
        function pump() {
          return rd.read().then(function (st) {
            if (st.done) {
              var buf = new Uint8Array(got), o = 0; parts.forEach(function (p) { buf.set(p, o); o += p.length; });
              if (cache) cache.put(url, new Response(buf.slice(0))).catch(function () {});
              return buf.buffer;
            }
            parts.push(st.value); got += st.value.length; if (onProgress) onProgress(got, total); return pump();
          });
        }
        return pump();
      });
    });
  });
}
function loadSession(post) {
  if (session) return Promise.resolve(session);
  if (!ortLoaded) {
    importScripts(ORT_URL + "ort.webgpu.min.js"); ortLoaded = true;
    ort.env.wasm.wasmPaths = ORT_URL; ort.env.wasm.numThreads = 1;
  }
  return cachedFetch(MODEL_URL, function (got, total) { post({ type: "progress", stage: "modelo", done: got, total: total }); })
    .then(function (buf) {
      modelBuf = buf;
      var hasGpu = !!(self.navigator && navigator.gpu);
      return (hasGpu ? makeSession("webgpu").catch(function () { return makeSession("wasm"); }) : makeSession("wasm"));
    });
}
function makeSession(ep) {
  return ort.InferenceSession.create(modelBuf, { executionProviders: [ep], graphOptimizationLevel: "all" }).then(function (s) { session = s; sessionEp = ep; return s; });
}
// si la tarjeta gráfica se queda colgada (pasa con la pestaña en segundo plano), se sigue con el procesador
function runChunk(feeds) {
  if (sessionEp !== "webgpu") return session.run(feeds);
  var timer;
  var to = new Promise(function (ok, ko) { timer = setTimeout(function () { ko(new Error("gpu-timeout")); }, 60000); });
  return Promise.race([session.run(feeds), to]).then(function (r) { clearTimeout(timer); return r; }, function (e) {
    clearTimeout(timer);
    return makeSession("wasm").then(function (s) { return s.run(feeds); });
  });
}

function separate(L, R, post) {
  return loadSession(post).then(function (sess) {
    var n = L.length, pad = GEN - (n % GEN), tot = TRIM + n + pad + TRIM;
    var mL = new Float32Array(tot), mR = new Float32Array(tot); mL.set(L, TRIM); mR.set(R, TRIM);
    var outL = new Float32Array(n + pad + GEN), outR = new Float32Array(n + pad + GEN);
    var starts = []; for (var s = 0; s + CHUNK <= tot; s += GEN) starts.push(s);
    var size = DIM_F * DIM_T, input = new Float32Array(4 * size);
    var t0 = Date.now(), idx = 0;
    function step() {
      if (idx >= starts.length) return Promise.resolve();
      var s = starts[idx];
      stftChunk(mL.subarray(s, s + CHUNK), input.subarray(0, size), input.subarray(size, 2 * size));
      stftChunk(mR.subarray(s, s + CHUNK), input.subarray(2 * size, 3 * size), input.subarray(3 * size, 4 * size));
      var feeds = {}; feeds[session.inputNames[0]] = new ort.Tensor("float32", input, [1, 4, DIM_F, DIM_T]);
      return runChunk(feeds).then(function (res) {
        var y = res[session.outputNames[0]].data;
        var cL = istftChunk(y.subarray(0, size), y.subarray(size, 2 * size)), cR = istftChunk(y.subarray(2 * size, 3 * size), y.subarray(3 * size, 4 * size));
        outL.set(cL.subarray(TRIM, CHUNK - TRIM), idx * GEN); outR.set(cR.subarray(TRIM, CHUNK - TRIM), idx * GEN);
        idx++;
        var el = (Date.now() - t0) / 1000;
        post({ type: "progress", stage: "separar", done: idx, total: starts.length, eta: el / idx * (starts.length - idx) });
        return step();
      });
    }
    return step().then(function () {
      var iL = outL.slice(0, n), iR = outR.slice(0, n), vL = new Float32Array(n), vR = new Float32Array(n);
      for (var i = 0; i < n; i++) { vL[i] = L[i] - iL[i]; vR[i] = R[i] - iR[i]; }
      return { musicL: iL, musicR: iR, vozL: vL, vozR: vR };
    });
  });
}

// ------------------------------------------------------------ cambio de tono (vocoder de fase + remuestreo)
function pitchShift(x, semis) {
  if (!semis) return x.slice();
  var ratio = Math.pow(2, semis / 12), N = 4096, Ha = 1024, Hs = Math.round(Ha * ratio), n = x.length;
  var nFr = Math.ceil(n / Ha) + 1, outLen = nFr * Hs + N, y = new Float64Array(outLen), wsum = new Float64Array(outLen);
  var win = new Float64Array(N); for (var i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
  var re = new Float64Array(N), im = new Float64Array(N), half = N / 2 + 1;
  var prevPh = new Float64Array(half), sumPh = new Float64Array(half), mag = new Float64Array(half), ph = new Float64Array(half);
  var omega = new Float64Array(half); for (var k = 0; k < half; k++) omega[k] = 2 * Math.PI * k * Ha / N;
  for (var f = 0; f < nFr; f++) {
    var s0 = f * Ha - N / 2;
    for (i = 0; i < N; i++) { var p = s0 + i; re[i] = (p >= 0 && p < n ? x[p] : 0) * win[i]; im[i] = 0; }
    fft2(re, im, false);
    for (k = 0; k < half; k++) { mag[k] = Math.hypot(re[k], im[k]); ph[k] = Math.atan2(im[k], re[k]); }
    // bloqueo de fase sencillo alrededor de los picos
    for (k = 0; k < half; k++) {
      if (f === 0) { sumPh[k] = ph[k]; }
      else {
        var dp = ph[k] - prevPh[k] - omega[k]; dp -= 2 * Math.PI * Math.round(dp / (2 * Math.PI));
        sumPh[k] += (omega[k] + dp) * Hs / Ha;
      }
      prevPh[k] = ph[k];
    }
    var outPh = new Float64Array(half);
    for (k = 0; k < half; k++) {
      var pk = k; // pico más cercano
      if (k > 0 && k < half - 1 && !(mag[k] >= mag[k - 1] && mag[k] >= mag[k + 1])) {
        var a = k, b = k; while (a > 0 && mag[a - 1] > mag[a]) a--; while (b < half - 1 && mag[b + 1] > mag[b]) b++;
        pk = (k - a <= b - k) ? a : b;
      }
      outPh[k] = sumPh[pk] + (ph[k] - ph[pk]);
    }
    for (k = 0; k < half; k++) { re[k] = mag[k] * Math.cos(outPh[k]); im[k] = mag[k] * Math.sin(outPh[k]); }
    for (k = 1; k < N / 2; k++) { re[N - k] = re[k]; im[N - k] = -im[k]; }
    fft2(re, im, true);
    var o0 = f * Hs;
    for (i = 0; i < N; i++) { y[o0 + i] += re[i] / N * win[i]; wsum[o0 + i] += win[i] * win[i]; }
  }
  for (i = 0; i < outLen; i++) if (wsum[i] > 1e-3) y[i] /= wsum[i];
  // remuestreo: el estirado dura ratio veces más; leerlo ratio veces más rápido devuelve la duración y sube/baja el tono
  var res = new Float32Array(n), off = N / 2;
  for (i = 0; i < n; i++) {
    var pos = off + i * ratio, j = Math.floor(pos), fr = pos - j;
    var a0 = y[j - 1] || 0, a1 = y[j] || 0, a2 = y[j + 1] || 0, a3 = y[j + 2] || 0;
    res[i] = a1 + 0.5 * fr * (a2 - a0 + fr * (2 * a0 - 5 * a1 + 4 * a2 - a3 + fr * (3 * (a1 - a2) + a3 - a0)));
  }
  // mismo volumen que el original
  var ei = 0, eo = 0; for (i = 0; i < n; i++) { ei += x[i] * x[i]; eo += res[i] * res[i]; }
  if (eo > 0) { var g = Math.min(4, Math.sqrt(ei / eo)); for (i = 0; i < n; i++) res[i] *= g; }
  return res;
}

// ------------------------------------------------------------ notas de la voz
function resampleMono(L, R, from, to) {
  var n = Math.floor(L.length * to / from), out = new Float64Array(n), r = from / to, w = Math.max(1, Math.round(r));
  for (var i = 0; i < n; i++) { var c = Math.floor(i * r), s = 0, m = 0; for (var k = 0; k < w && c + k < L.length; k++) { s += (L[c + k] + (R ? R[c + k] : L[c + k])) * 0.5; m++; } out[i] = m ? s / m : 0; }
  return out;
}
function pitchTrack(v, SR) { // YIN, 10 ms
  var W = 1024, H = SR / 100, tmin = Math.floor(SR / 600), tmax = Math.floor(SR / 70), F = 4096;
  var nF = Math.floor((v.length - W - tmax) / H), f0 = new Float64Array(nF), conf = new Float64Array(nF), rms = new Float64Array(nF);
  var ar = new Float64Array(F), ai = new Float64Array(F), br = new Float64Array(F), bi = new Float64Array(F);
  var d = new Float64Array(tmax + 1), cm = new Float64Array(tmax + 1), cs = new Float64Array(W + tmax + 1);
  for (var f = 0; f < nF; f++) {
    var s = f * H, e = 0, i, t;
    for (i = 0; i < W; i++) e += v[s + i] * v[s + i];
    rms[f] = Math.sqrt(e / W);
    ar.fill(0); ai.fill(0); br.fill(0); bi.fill(0);
    for (i = 0; i < W + tmax; i++) ar[i] = v[s + i];
    for (i = 0; i < W; i++) br[i] = v[s + i];
    fft2(ar, ai, false); fft2(br, bi, false);
    for (i = 0; i < F; i++) { var xr = ar[i] * br[i] + ai[i] * bi[i], xi = ai[i] * br[i] - ar[i] * bi[i]; ar[i] = xr; ai[i] = xi; }
    fft2(ar, ai, true);
    cs[0] = 0; for (i = 0; i < W + tmax; i++) cs[i + 1] = cs[i] + v[s + i] * v[s + i];
    var run = 0; cm[0] = 1;
    for (t = 1; t <= tmax; t++) {
      var et = cs[t + W] - cs[t]; d[t] = e + et - 2 * ar[t] / F; run += d[t];
      cm[t] = run > 0 ? d[t] * t / run : 1;
    }
    var best = -1;
    for (t = tmin; t <= tmax; t++) if (cm[t] < 0.15) { best = t; break; }
    if (best < 0) { best = tmin; for (t = tmin; t <= tmax; t++) if (cm[t] < cm[best]) best = t; }
    else while (best + 1 <= tmax && cm[best + 1] < cm[best]) best++;
    var pp = best;
    if (best > 0 && best < tmax) { var a = cm[best - 1], b = cm[best], c = cm[best + 1], den = a - 2 * b + c; if (Math.abs(den) > 1e-12) pp = best + 0.5 * (a - c) / den; }
    f0[f] = SR / pp; conf[f] = 1 - cm[best];
  }
  return { f0: f0, conf: conf, rms: rms, hop: H / SR };
}
function median(a) { var b = a.slice().sort(function (x, y) { return x - y; }); var m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; }
function notesFrom(pt) {
  var n = pt.f0.length, rs = Array.prototype.slice.call(pt.rms).sort(function (a, b) { return a - b; }), thr = rs[Math.floor(n * 0.4)];
  var mid = new Float64Array(n), voiced = new Uint8Array(n);
  for (var i = 0; i < n; i++) { voiced[i] = pt.conf[i] > 0.8 && pt.rms[i] > thr && pt.f0[i] > 75 && pt.f0[i] < 600 ? 1 : 0; mid[i] = voiced[i] ? 69 + 12 * Math.log2(pt.f0[i] / 440) : 0; }
  var sm = new Float64Array(n);
  for (i = 0; i < n; i++) { if (!voiced[i]) { sm[i] = NaN; continue; } var w = []; for (var k = -3; k <= 3; k++) w.push(i + k >= 0 && i + k < n ? mid[i + k] : 0); sm[i] = median(w); if (!sm[i]) sm[i] = NaN; }
  var notes = [], cur = null;
  for (i = 0; i < n; i++) {
    var p = sm[i];
    if (isNaN(p)) { if (cur) { notes.push(cur); cur = null; } continue; }
    if (cur && Math.abs(median(cur.p) - p) < 0.7) { cur.p.push(p); cur.e = i; }
    else { if (cur) notes.push(cur); cur = { s: i, e: i, p: [p] }; }
  }
  if (cur) notes.push(cur);
  var out = notes.filter(function (x) { return (x.e - x.s + 1) * pt.hop >= 0.09; }).map(function (x) { return { t: x.s * pt.hop, d: (x.e - x.s + 1) * pt.hop, m: median(x.p) }; });
  // octavas que se escapan: se acercan a las vecinas
  for (i = 0; i < out.length; i++) {
    var nb = []; for (k = Math.max(0, i - 4); k < Math.min(out.length, i + 5); k++) nb.push(out[k].m);
    var md = median(nb); while (out[i].m - md > 7) out[i].m -= 12; while (md - out[i].m > 7) out[i].m += 12;
  }
  return out;
}
function tempoOf(L, R, SR) { // pulso a partir de los golpes de la música
  var x = resampleMono(L, R, SR, 22050), H = 256, W = 1024, nF = Math.floor((x.length - W) / H), prev = null, of = new Float64Array(nF);
  var re = new Float64Array(W), im = new Float64Array(W), hw = new Float64Array(W);
  for (var i = 0; i < W; i++) hw[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (W - 1));
  for (var f = 0; f < nF; f++) {
    for (i = 0; i < W; i++) { re[i] = x[f * H + i] * hw[i]; im[i] = 0; }
    fft2(re, im, false);
    var cur = new Float64Array(W / 2 + 1), s = 0;
    for (i = 0; i <= W / 2; i++) { cur[i] = Math.log1p(Math.hypot(re[i], im[i])); if (prev) s += Math.max(0, cur[i] - prev[i]); }
    of[f] = s; prev = cur;
  }
  var mean = 0; for (f = 0; f < nF; f++) mean += of[f]; mean /= nF; for (f = 0; f < nF; f++) of[f] -= mean;
  var fps = 22050 / H, best = 0, bestL = 0;
  for (var l = Math.floor(fps * 60 / 200); l < Math.floor(fps * 60 / 50); l++) {
    var a = 0; for (f = 0; f + l < nF; f++) a += of[f] * of[f + l];
    if (a > best) { best = a; bestL = l; }
  }
  var bpm = 60 / (bestL / fps); while (bpm < 60) bpm *= 2; while (bpm > 160) bpm /= 2;
  var P = 60 / bpm, bp = 0, bs = -1e18;
  for (var ph = 0; ph < P; ph += 0.01) { var sc = 0; for (var k = 0; ; k++) { var ix = Math.round((ph + k * P) * fps); if (ix >= nF) break; sc += of[ix]; } if (sc > bs) { bs = sc; bp = ph; } }
  return { bpm: Math.round(bpm * 10) / 10, phase: bp };
}
function melody(vL, vR, mL, mR, SR, post) {
  post({ type: "progress", stage: "notas", done: 0, total: 3 });
  var v = resampleMono(vL, vR, SR, 16000);
  var pt = pitchTrack(v, 16000);
  post({ type: "progress", stage: "notas", done: 1, total: 3 });
  var ns = notesFrom(pt);
  post({ type: "progress", stage: "notas", done: 2, total: 3 });
  var tp = tempoOf(mL, mR, SR);
  post({ type: "progress", stage: "notas", done: 3, total: 3 });
  return { notes: ns, bpm: tp.bpm, phase: tp.phase };
}

// ------------------------------------------------------------ mensajes
if (typeof self !== "undefined" && typeof importScripts === "function") {
  self.onmessage = function (ev) {
    var d = ev.data || {}, id = d.id;
    function post(m) { m.id = id; self.postMessage(m); }
    Promise.resolve().then(function () {
      if (d.type === "separar") return separate(d.L, d.R, post).then(function (r) { self.postMessage({ id: id, type: "ok", result: r }, [r.musicL.buffer, r.musicR.buffer, r.vozL.buffer, r.vozR.buffer]); });
      if (d.type === "tono") { var out = d.chans.map(function (c, i) { post({ type: "progress", stage: "tono", done: i, total: d.chans.length }); return pitchShift(c, d.semis); }); self.postMessage({ id: id, type: "ok", result: out }, out.map(function (c) { return c.buffer; })); return; }
      if (d.type === "notas") { var m = melody(d.vL, d.vR, d.mL, d.mR, d.sr, post); post({ type: "ok", result: m }); return; }
      throw new Error("Orden desconocida");
    }).catch(function (e) { post({ type: "error", error: (e && e.message) || String(e) }); });
  };
}
if (typeof module !== "undefined") module.exports = { stftChunk: stftChunk, istftChunk: istftChunk, pitchShift: pitchShift, melody: melody, fft6144: fft6144, CHUNK: CHUNK, DIM_F: DIM_F, DIM_T: DIM_T };
