/* Cancionero de Papá — «Desde un audio»: se sube un mp3, se separa la voz de la música,
   se baja o sube el tono y se sacan las notas de la voz para escucharlas con el piano
   y guardarlas en el cancionero. Todo se hace en el aparato (audio-worker.js). */
(function () {
  "use strict";
  var SR = 44100;
  var S = window.AUDIO_STATE = window.AUDIO_STATE || { pos: 0, file: null, title: "", orig: null, sep: null, semis: 0, shifted: null, mel: null, busy: null, err: null };
  var CUR = S, repaint = function () { paint(); };
  var worker = null, seq = 0, waits = {}, ctx = null, playing = null, api = null, $root = null;
  var NS = ["Do", "Do#", "Re", "Re#", "Mi", "Fa", "Fa#", "Sol", "Sol#", "La", "La#", "Si"];

  function h(tag, attrs) {
    var e = document.createElement(tag);
    for (var k in attrs || {}) {
      var v = attrs[k]; if (v == null || v === false) continue;
      if (k === "class") e.className = v; else if (k === "text") e.textContent = v;
      else if (k.slice(0, 2) === "on") e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? "" : v);
    }
    for (var i = 2; i < arguments.length; i++) add(e, arguments[i]);
    return e;
  }
  function add(e, c) { if (c == null || c === false) return; if (Array.isArray(c)) c.forEach(function (x) { add(e, x); }); else e.appendChild(typeof c === "string" ? document.createTextNode(c) : c); }

  function tonoLabel(s) {
    if (!s) return "Tono original";
    var a = Math.abs(s), t = Math.floor(a / 2), half = a % 2, txt;
    if (!t) txt = "Medio tono"; else txt = (t === 1 ? "1 tono" : t + " tonos") + (half ? " y medio" : "");
    return txt + (s < 0 ? " menos" : " más");
  }
  function fileTono(s) { if (!s) return "tono original"; var t = Math.abs(s) / 2; return String(t).replace(".", ",") + (t === 1 ? " tono" : " tonos") + (s < 0 ? " menos" : " mas"); }
  function fmtTime(sec) { sec = Math.max(0, Math.round(sec)); return Math.floor(sec / 60) + ":" + String(sec % 60).padStart(2, "0"); }
  function noteName(m) { m = Math.round(m); return NS[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1); }

  // ------------------------------------------------------------ el trabajador
  function run(msg, transfer) {
    if (!worker) {
      worker = new Worker("audio-worker.js?v=3");
      worker.onmessage = function (ev) {
        var d = ev.data || {}, w = waits[d.id]; if (!w) return;
        if (d.type === "progress") { w.onProgress && w.onProgress(d); return; }
        delete waits[d.id];
        if (d.type === "error") w.ko(new Error(d.error)); else w.ok(d.result);
      };
      worker.onerror = function (e) { Object.keys(waits).forEach(function (k) { waits[k].ko(new Error("El procesador de audio ha fallado: " + (e.message || "error"))); delete waits[k]; }); worker = null; };
    }
    var id = ++seq;
    return new Promise(function (ok, ko) { waits[id] = { ok: ok, ko: ko, onProgress: msg.onProgress }; delete msg.onProgress; msg.id = id; worker.postMessage(msg, transfer || []); });
  }

  // ------------------------------------------------------------ sonido
  function ac() { if (!ctx) { var AC = window.AudioContext || window.webkitAudioContext; ctx = new AC(); } if (ctx.state === "suspended") ctx.resume(); return ctx; }
  function stop() { if (playing) { try { playing.stop(); } catch (e) {} playing = null; } repaint(); }
  function buffer(L, R) { var c = ac(), b = c.createBuffer(2, L.length, SR); b.copyToChannel ? (b.copyToChannel(L, 0), b.copyToChannel(R || L, 1)) : (b.getChannelData(0).set(L), b.getChannelData(1).set(R || L)); return b; }
  // tracks: [[L,R,gain]] · notes: [{t,d,m}] · o.from: segundo de inicio · o.ab: canción y piano a la vez, oyendo uno u otro
  function play(key, tracks, notes, o) {
    o = o || {}; stop();
    var c = ac(), from = Math.max(0, o.from || 0), t0 = c.currentTime + 0.15, srcs = [], master = c.createGain(), gS = c.createGain(), gP = c.createGain();
    master.gain.value = 0.9; master.connect(c.destination);
    if (o.split && c.createStereoPanner) { var pS = c.createStereoPanner(), pP = c.createStereoPanner(); pS.pan.value = -1; pP.pan.value = 1; gS.connect(pS); pS.connect(master); gP.connect(pP); pP.connect(master); }
    else { gS.connect(master); gP.connect(master); }
    var len = 0;
    (tracks || []).forEach(function (tr) {
      var s = c.createBufferSource(), g = c.createGain(); s.buffer = buffer(tr[0], tr[1]); g.gain.value = tr[2] == null ? 1 : tr[2];
      s.connect(g); g.connect(gS); if (from < s.buffer.duration) s.start(t0, from); srcs.push(s); len = Math.max(len, tr[0].length / SR);
    });
    (notes || []).forEach(function (n) {
      if (n.t + n.d < from) return;
      var st = Math.max(0, n.t - from);
      window.CORE.pianoNote(c, gP, 440 * Math.pow(2, (n.m - 69) / 12), t0 + st, Math.max(0.12, n.d - Math.max(0, from - n.t)));
      len = Math.max(len, n.t + n.d + 1);
    });
    var timer = setTimeout(function () { if (playing && playing.key === key) { playing = null; repaint(); } }, (len - from + 0.5) * 1000);
    playing = { key: key, ab: !!o.ab, split: !!o.split, sides: (tracks && tracks.length ? "c" : "") + (notes && notes.length ? "p" : ""), side: "cancion", gS: gS, gP: gP, ctx: c, t0: t0, from: from, len: len,
      stop: function () { clearTimeout(timer); srcs.forEach(function (s) { try { s.stop(); } catch (e) {} }); try { master.disconnect(); } catch (e) {} } };
    if (o.ab) { gP.gain.value = 0; gS.gain.value = 1; }
    repaint(); tick();
  }
  function now() { return playing ? Math.max(playing.from, playing.from + playing.ctx.currentTime - playing.t0) : null; }
  function tick() { // reloj y barra mientras suena
    if (!playing) return;
    var t = now(), el = document.getElementById("au-now"), sl = document.getElementById("au-pos");
    if (el) el.textContent = fmtTime(t) + " / " + fmtTime(CUR.dur || playing.len);
    ["c", "p"].forEach(function (k) { var ck = document.getElementById("au-now-" + k); if (ck && playing.sides.indexOf(k) >= 0) ck.textContent = fmtTime(t); });
    if (sl && !sl.matches(":active")) sl.value = Math.floor(t);
    CUR.pos = Math.floor(t);
    requestAnimationFrame(tick);
  }
  function swap() { // cambia lo que se oye sin parar: canción ⇄ piano
    if (!playing || !playing.ab) return;
    var c = playing.ctx, t = c.currentTime, toPiano = playing.side === "cancion";
    playing.gS.gain.setTargetAtTime(toPiano ? 0 : 1, t, 0.03); playing.gP.gain.setTargetAtTime(toPiano ? 1 : 0, t, 0.03);
    playing.side = toPiano ? "piano" : "cancion"; repaint();
  }
  function wav(L, R) {
    var n = L.length, buf = new ArrayBuffer(44 + n * 4), v = new DataView(buf), o = 0;
    function str(s) { for (var i = 0; i < s.length; i++) v.setUint8(o++, s.charCodeAt(i)); }
    function u32(x) { v.setUint32(o, x, true); o += 4; } function u16(x) { v.setUint16(o, x, true); o += 2; }
    str("RIFF"); u32(36 + n * 4); str("WAVE"); str("fmt "); u32(16); u16(1); u16(2); u32(SR); u32(SR * 4); u16(4); u16(16); str("data"); u32(n * 4);
    for (var i = 0; i < n; i++) { var a = Math.max(-1, Math.min(1, L[i])), b = Math.max(-1, Math.min(1, R[i])); v.setInt16(o, a * 32767, true); v.setInt16(o + 2, b * 32767, true); o += 4; }
    return new Blob([buf], { type: "audio/wav" });
  }
  function download(name, L, R) {
    var a = h("a", { href: URL.createObjectURL(wav(L, R)), download: name + ".wav" }); document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  }

  // ------------------------------------------------------------ pasos
  function pick(file) {
    stop(); S.err = null;
    S.file = { name: file.name }; S.title = file.name.replace(/\.[^.]+$/, "").replace(/[_]+/g, " ").trim(); S.orig = null; S.sep = null; S.shifted = null; S.mel = null; S.semis = 0;
    S.busy = { msg: "Abriendo el audio…" }; paint();
    file.arrayBuffer().then(function (ab) {
      var OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext, oc = new OAC(2, SR, SR);
      return new Promise(function (ok, ko) { var p = oc.decodeAudioData(ab, ok, function () { ko(new Error("No se puede leer este archivo de audio.")); }); if (p && p.then) p.then(ok, function () {}); });
    }).then(function (b) {
      var L = b.getChannelData(0).slice(), R = b.numberOfChannels > 1 ? b.getChannelData(1).slice() : L.slice();
      S.orig = { L: L, R: R, dur: L.length / SR }; S.dur = S.orig.dur; S.busy = null; paint();
    }).catch(function (e) { S.busy = null; S.err = e.message; paint(); });
  }
  function separar() {
    stop(); S.err = null; S.busy = { msg: "Preparando…" }; paint();
    run({ type: "separar", L: S.orig.L.slice(), R: S.orig.R.slice(), onProgress: function (p) {
      if (p.stage === "modelo") S.busy = { msg: "Bajando el separador (solo la primera vez)", sub: p.total ? Math.round(p.done / 1048576) + " de " + Math.round(p.total / 1048576) + " MB" : Math.round(p.done / 1048576) + " MB", frac: p.total ? p.done / p.total : null };
      else S.busy = { msg: "Separando la voz de la música", sub: "Parte " + p.done + " de " + p.total + (p.eta != null && p.done ? " · quedan unos " + Math.max(1, Math.round(p.eta / 60)) + " min" : ""), frac: p.done / p.total };
      paint();
    } }).then(function (r) {
      S.sep = { mL: r.musicL, mR: r.musicR, vL: r.vozL, vR: r.vozR }; S.shifted = null; S.semis = 0; S.busy = null; paint();
    }).catch(function (e) { S.busy = null; S.err = e.message; paint(); });
  }
  function tono(semis) {
    stop(); S.err = null; S.semis = semis; S.shifted = null;
    if (!semis) { paint(); return; }
    var chans = [S.orig.L, S.orig.R]; if (S.sep) chans = chans.concat([S.sep.mL, S.sep.mR, S.sep.vL, S.sep.vR]);
    S.busy = { msg: "Cambiando el tono a «" + tonoLabel(semis).toLowerCase() + "»…" }; paint();
    run({ type: "tono", semis: semis, chans: chans.map(function (c) { return c.slice(); }), onProgress: function (p) { S.busy.sub = "Pista " + (p.done + 1) + " de " + p.total; S.busy.frac = p.done / p.total; paint(); } })
      .then(function (out) {
        if (S.semis !== semis) return;
        S.shifted = { L: out[0], R: out[1] }; if (out.length > 2) { S.shifted.mL = out[2]; S.shifted.mR = out[3]; S.shifted.vL = out[4]; S.shifted.vR = out[5]; }
        S.busy = null; paint();
      }).catch(function (e) { S.busy = null; S.err = e.message; paint(); });
  }
  function notas() {
    stop(); S.err = null; S.busy = { msg: "Escuchando la voz y sacando las notas…" }; paint();
    run({ type: "notas", vL: S.sep.vL, vR: S.sep.vR, mL: S.sep.mL, mR: S.sep.mR, sr: SR, onProgress: function (p) { S.busy.frac = p.done / p.total; paint(); } })
      .then(function (r) { S.mel = r; S.busy = null; paint(); }).catch(function (e) { S.busy = null; S.err = e.message; paint(); });
  }
  function cur() { // pistas en el tono elegido
    var sh = S.semis && S.shifted ? S.shifted : null, sep = S.sep;
    return {
      orig: sh ? [sh.L, sh.R] : [S.orig.L, S.orig.R],
      music: sep ? (sh && sh.mL ? [sh.mL, sh.mR] : [sep.mL, sep.mR]) : null,
      voz: sep ? (sh && sh.vL ? [sh.vL, sh.vR] : [sep.vL, sep.vR]) : null
    };
  }
  function melNotes() { return S.mel ? S.mel.notes.map(function (n) { return { t: n.t, d: n.d, m: Math.round(n.m) + S.semis }; }) : []; }
  function phrases() {
    var ns = melNotes(), P = 60 / S.mel.bpm, out = [], line = null, lastEnd = -1e9;
    ns.forEach(function (n) {
      if (!line || n.t - lastEnd > 1.5 * P) { line = { t: n.t, notes: [] }; out.push(line); }
      line.notes.push(n); lastEnd = n.t + n.d;
    });
    return out;
  }
  function guardar() {
    var P = 60 / S.mel.bpm, ph = S.mel.phase, lines = [], lastE = -1;
    phrases().forEach(function (fr) {
      var units = [];
      fr.notes.forEach(function (n) {
        var pos = Math.round((n.t - ph) / P * 2) / 2, e = Math.max(pos + 0.5, Math.round((n.t + n.d - ph) / P * 2) / 2);
        if (pos < lastE) pos = lastE; if (e <= pos) e = pos + 0.5; lastE = e;
        units.push({ t: "·", n: [noteName(n.m)], pos: pos, e: e });
      });
      lines.push({ cues: [], units: units });
    });
    var title = (S.title || "Canción") + " · melodía" + (S.semis ? " (" + tonoLabel(S.semis).toLowerCase() + ")" : "");
    var song = { title: title, ts: "4/4", tempo: Math.round(S.mel.bpm), page: "", general: ["Notas sacadas de la grabación: repasarlas con el audio"], sections: [{ label: "", lines: lines }] };
    var t = cur(), kinds = [["orig", t.orig], ["music", t.music], ["voz", t.voz]].filter(function (x) { return x[1]; }), paths = {}, i = 0;
    S.busy = { msg: "Guardando los audios con la canción…", sub: "", frac: 0 }; paint();
    function next() {
      if (i >= kinds.length) return Promise.resolve();
      var k = kinds[i];
      S.busy.sub = "Pista " + (i + 1) + " de " + kinds.length + " · preparando el mp3"; S.busy.frac = i / kinds.length; paint();
      return toMp3(k[1][0], k[1][1]).then(function (b64) {
        S.busy.sub = "Pista " + (i + 1) + " de " + kinds.length + " · subiendo"; paint();
        return api.api("audio", { method: "POST", body: { data: b64, base: S.title || "cancion", kind: k[0] } });
      }).then(function (r) { paths[k[0]] = r.path; i++; return next(); });
    }
    next().then(function () {
      S.busy = { msg: "Guardando en el cancionero…" }; paint();
      return api.saveRow({ title: title, page: "", photos: [], song: song, audio: { bpm: S.mel.bpm, offset: S.mel.phase, semis: S.semis, tracks: paths } });
    }).then(function (r) { S.busy = null; api.go("#/c/" + encodeURIComponent(r.id)); })
      .catch(function (e) { S.busy = null; S.err = "No se ha podido guardar: " + e.message; paint(); });
  }

  // ------------------------------------------------------------ pantalla
  function btnPlay(key, label, tracks, notes) {
    var on = playing && playing.key === key;
    return h("button", { class: "btn small" + (on ? " on" : ""), type: "button", disabled: CUR.busy ? true : null, text: on ? "■ Parar" : "▶ " + label, onclick: function () { if (on) stop(); else { play(key, tracks, notes, { from: CUR.pos || 0 }); playing.cfg = { tracks: tracks, notes: notes }; } } });
  }
  function trackRow(key, name, sub, ch) {
    return h("li", { class: "au-track" },
      h("div", {}, h("b", { text: name }), h("span", { text: sub })),
      h("div", { class: "au-btns" }, btnPlay(key, "Escuchar", [[ch[0], ch[1]]]),
        h("button", { class: "btn small ghost", type: "button", disabled: S.busy ? true : null, text: "Descargar", onclick: function () { download((S.title || "cancion") + " - " + name.toUpperCase() + " - " + fileTono(S.semis), ch[0], ch[1]); } })));
  }
  function goTo(sec) {
    CUR.pos = sec;
    if (playing) { var k = playing.key, ab = playing.ab, sp = playing.split, side = playing.side; var cfg = playing.cfg; play(k, cfg.tracks, cfg.notes, { from: sec, ab: ab, split: sp }); playing.cfg = cfg; if (ab && side === "piano") swap(); }
    else repaint();
  }
  function compare(t, ns, label) {
    var dur = CUR.dur, src = CUR.cmpSrc || (t.voz ? "voz" : "orig");
    var pick = { orig: t.orig, music: t.music, voz: t.voz }[src] || t.orig, song = [[pick[0], pick[1], 0.9]];
    var on = playing && playing.key === "ab", side = on ? playing.side : null, both = playing && playing.key === "lr";
    function start(key, tracks, notes, o) { o = o || {}; o.from = CUR.pos || 0; play(key, tracks, notes, o); playing.cfg = { tracks: tracks, notes: notes }; }
    function clock(k) { var act = playing && playing.sides && playing.sides.indexOf(k) >= 0; return h("span", { id: "au-now-" + k, class: "au-clock" + (act ? " live" : ""), text: fmtTime(act ? now() : CUR.pos || 0) }); }
    var sl = h("input", { type: "range", id: "au-pos", class: "au-range", min: 0, max: Math.floor(dur), step: 1, value: CUR.pos || 0, "aria-label": "Momento de la canción",
      oninput: function (e) { var v = +e.target.value; CUR.pos = v; document.getElementById("au-now").textContent = fmtTime(v) + " / " + fmtTime(dur); ["c", "p"].forEach(function (k) { var x = document.getElementById("au-now-" + k); if (x && !(playing && playing.sides.indexOf(k) >= 0)) x.textContent = fmtTime(v); }); },
      onchange: function (e) { goTo(+e.target.value); } });
    var srcSel = h("select", { class: "input au-sel", "aria-label": "Qué versión de la canción", onchange: function (e) { CUR.cmpSrc = e.target.value; stop(); } },
      [["voz", "Solo la voz"], ["orig", "Canción entera"], ["music", "Sin voz (solo música)"]].filter(function (x) { return x[0] === "orig" || t[x[0]]; }).map(function (x) { return h("option", { value: x[0], text: x[1], selected: x[0] === src ? true : null }); }));
    var cOn = playing && playing.key === "c", pOn = playing && playing.key === "pi";
    return h("div", { class: "au-cmp" },
      h("div", { class: "au-cmp-head" }, h("b", { text: "Comparar canción y piano" }), h("span", { id: "au-now", class: "au-clock", text: fmtTime(playing ? now() : CUR.pos || 0) + " / " + fmtTime(dur) })),
      sl,
      h("div", { class: "au-btns" },
        h("button", { class: "btn small", type: "button", text: "−5 s", onclick: function () { goTo(Math.max(0, (playing ? Math.floor(now()) : CUR.pos || 0) - 5)); } }),
        h("button", { class: "btn small", type: "button", text: "+5 s", onclick: function () { goTo(Math.min(Math.floor(dur), (playing ? Math.floor(now()) : CUR.pos || 0) + 5)); } })),
      h("div", { class: "au-cmp-grid" },
        h("div", { class: "au-side" },
          h("div", { class: "au-side-top" }, h("b", { text: "Canción" }), h("small", { text: "izquierda" })), clock("c"), srcSel,
          h("button", { class: "btn" + (cOn ? " on" : ""), type: "button", disabled: CUR.busy ? true : null, text: cOn ? "■ Parar" : "▶ Desde aquí",
            onclick: function () { if (cOn) stop(); else start("c", song, null); } })),
        h("div", { class: "au-side" },
          h("div", { class: "au-side-top" }, h("b", { text: "Piano" }), h("small", { text: "derecha" })), clock("p"),
          h("div", { class: "au-sel au-ph", text: ns.length + " notas" + (label ? " · " + label : "") }),
          h("button", { class: "btn" + (pOn ? " on" : ""), type: "button", disabled: CUR.busy ? true : null, text: pOn ? "■ Parar" : "▶ Desde aquí",
            onclick: function () { if (pOn) stop(); else start("pi", null, ns); } }))),
      h("button", { class: "btn primary au-wide" + (both ? " on" : ""), type: "button", disabled: CUR.busy ? true : null,
        text: both ? "■ Parar las dos" : "▶ Las dos a la vez: canción por la izquierda, piano por la derecha",
        onclick: function () { if (both) stop(); else start("lr", song, ns, { split: true }); } }),
      h("div", { class: "au-ab" },
        on ? h("button", { class: "btn au-swap", type: "button", onclick: swap }, "Ahora suena: ", h("b", { text: side === "piano" ? "el piano" : "la canción" }), h("small", { text: "Toca para cambiar sin parar" }))
          : h("button", { class: "btn", type: "button", disabled: CUR.busy ? true : null, text: "▶ Alternar: oír una u otra en el mismo segundo", onclick: function () { start("ab", song, ns, { ab: true }); } }),
        on ? h("button", { class: "btn small", type: "button", text: "■ Parar", onclick: stop }) : null),
      h("p", { class: "au-hint", text: "Las dos van siempre al mismo segundo. Con auriculares, «las dos a la vez» pone la canción en un oído y el piano en el otro." }));
  }
  function paint() {
    if (!$root || !/^#\/audio/.test(location.hash)) return;
    var out = [h("h1", { style: "font-size:34px", text: "Desde un audio" }),
      h("p", { class: "lede", text: "Sube la grabación de una canción. Se separa la voz de la música, se le cambia el tono y se sacan las notas de la voz para escucharlas con el piano. Se hace todo en este aparato, sin coste." })];
    if (S.err) out.push(h("div", { class: "note err" }, h("p", { text: S.err })));
    if (S.busy) {
      var bar = h("div", { class: "au-bar" }, h("i", { style: "width:" + Math.round((S.busy.frac || 0) * 100) + "%" + (S.busy.frac == null ? ";animation:au-slide 1.4s linear infinite;width:30%" : "") }));
      out.push(h("div", { class: "au-busy", role: "status" }, h("b", { text: S.busy.msg }), S.busy.sub ? h("span", { text: S.busy.sub }) : null, bar,
        h("span", { class: "au-hint", text: "No cierres esta pantalla mientras trabaja." })));
    }
    // 1. canción
    var inp = h("input", { type: "file", accept: "audio/*,.mp3,.m4a,.wav", onchange: function (e) { var f = e.target.files && e.target.files[0]; if (f) pick(f); } });
    var c1 = h("section", { class: "au-card" }, h("h2", {}, h("span", { class: "au-n", text: "1" }), "La canción"),
      h("label", { class: "btn primary au-pick" }, inp, S.file ? "Cambiar de audio" : "Elegir el audio (mp3)"),
      S.file ? h("p", { class: "au-file" }, h("b", { text: S.file.name }), S.orig ? " · " + fmtTime(S.orig.dur) : "") : null);
    if (S.orig) c1.append(h("div", { class: "field", style: "margin-top:12px" }, h("label", { for: "au-t", text: "Nombre de la canción" }),
      h("input", { class: "input", id: "au-t", value: S.title, oninput: function (e) { S.title = e.target.value; } })));
    out.push(c1);
    if (S.orig) {
      // 2. separar
      var c2 = h("section", { class: "au-card" }, h("h2", {}, h("span", { class: "au-n", text: "2" }), "Voz y música por separado"));
      if (!S.sep) c2.append(h("p", { class: "lede", text: "En un ordenador tarda unos minutos por canción; en el móvil, algo más. La primera vez se baja el separador (66 MB) y luego queda guardado." }),
        h("button", { class: "btn primary", type: "button", disabled: S.busy ? true : null, text: "Separar la voz de la música", onclick: separar }));
      // 3. tono
      var sel = h("select", { class: "input au-sel", id: "au-tono", disabled: S.busy ? true : null, onchange: function (e) { tono(+e.target.value); } });
      for (var s = 6; s >= -6; s--) sel.append(h("option", { value: s, text: tonoLabel(s), selected: s === S.semis ? true : null }));
      var t = cur(), tl = tonoLabel(S.semis).toLowerCase();
      var tracks = h("ul", { class: "au-tracks" }, trackRow("o", "Original", tl, t.orig),
        t.music ? trackRow("m", "Sin voz", "solo la música · " + tl, t.music) : null,
        t.voz ? trackRow("v", "Solo voz", "sin la música · " + tl, t.voz) : null);
      out.push(c2);
      c2.append(h("div", { class: "field au-tono" }, h("label", { for: "au-tono", text: "Tono" }), sel), tracks);
      // 4. notas
      if (S.sep) {
        var c4 = h("section", { class: "au-card" }, h("h2", {}, h("span", { class: "au-n", text: "3" }), "Las notas de la melodía"));
        if (!S.mel) c4.append(h("p", { class: "lede", text: "Se escucha la voz sola y se apunta cada nota que canta. Sale una aproximación: conviene oírla con el piano para ver si está bien." }),
          h("button", { class: "btn primary", type: "button", disabled: S.busy ? true : null, text: "Sacar las notas", onclick: notas }));
        else {
          var ns = melNotes(), fr = phrases();
          c4.append(h("p", { class: "lede", text: ns.length + " notas en " + fr.length + " frases · negra = " + Math.round(S.mel.bpm) + " · " + tl }),
            h("div", { class: "au-btns au-check" },
              btnPlay("p", "Piano solo", null, ns),
              t.music ? btnPlay("pm", "Piano con la música", [[t.music[0], t.music[1], 0.8]], ns) : null,
              t.voz ? btnPlay("pv", "Piano con la voz", [[t.voz[0], t.voz[1], 0.9]], ns) : null),
            compare(t, ns, tl),
            h("p", { class: "lede", text: "Toca una frase para ir a ese momento." }),
            h("ol", { class: "au-phr" }, fr.map(function (f) {
              var here = S.pos >= Math.floor(f.t) - 1 && S.pos < Math.floor(f.t) + 1;
              return h("li", { class: here ? "on" : null }, h("button", { type: "button", class: "au-go", onclick: function () { goTo(Math.max(0, Math.floor(f.t) - 1)); } },
                h("time", { text: fmtTime(f.t) }), h("span", { text: f.notes.map(function (n) { return noteName(n.m).replace(/\d+$/, ""); }).join(" ") })));
            })),
            h("div", { class: "au-btns" }, h("button", { class: "btn primary", type: "button", disabled: S.busy ? true : null, text: "Guardar en el cancionero", onclick: guardar }),
              h("button", { class: "btn small ghost", type: "button", disabled: S.busy ? true : null, text: "Sacarlas otra vez", onclick: notas })));
        }
        out.push(c4);
      }
    }
    $root.replaceChildren(h("div", { class: "wrap au" }, out));
  }

  // ------------------------------------------------------------ mp3 (lamejs) para guardar los audios
  var lameP = null;
  function lame() {
    if (window.lamejs) return Promise.resolve(window.lamejs);
    if (!lameP) lameP = new Promise(function (ok, ko) { var sc = document.createElement("script"); sc.src = "https://cdn.jsdelivr.net/npm/lamejs@1.2.1/lame.min.js"; sc.onload = function () { ok(window.lamejs); }; sc.onerror = function () { lameP = null; ko(new Error("No se ha podido cargar el compresor de mp3.")); }; document.head.appendChild(sc); });
    return lameP;
  }
  function toMp3(L, R) {
    return mp3Blob(L, R).then(function (blob) {
      return new Promise(function (ok) { var fr = new FileReader(); fr.onload = function () { ok(String(fr.result).split(",")[1]); }; fr.readAsDataURL(blob); });
    });
  }
  function mp3Blob(L, R, calidad, avance) { // calidad en kbps; sin ella, la que quepa en un envío
    return lame().then(function (lj) {
      return new Promise(function (ok) {
        var dur = L.length / SR, kbps = calidad || Math.max(48, Math.min(128, Math.floor(3.1e6 * 8 / 1000 / dur / 16) * 16));
        var enc = new lj.Mp3Encoder(2, SR, kbps), out = [], B = 1152 * 20, i = 0;
        var l16 = new Int16Array(B), r16 = new Int16Array(B);
        function step() {
          var t0 = Date.now();
          while (i < L.length && Date.now() - t0 < 40) {
            var n = Math.min(B, L.length - i);
            for (var k = 0; k < n; k++) { var a = Math.max(-1, Math.min(1, L[i + k])), b = Math.max(-1, Math.min(1, R[i + k])); l16[k] = a * 32767; r16[k] = b * 32767; }
            var buf = enc.encodeBuffer(l16.subarray(0, n), r16.subarray(0, n)); if (buf.length) out.push(new Uint8Array(buf)); i += n;
          }
          if (i < L.length) { if (avance) avance(i / L.length); setTimeout(step, 0); return; }
          var end = enc.flush(); if (end.length) out.push(new Uint8Array(end));
          ok(new Blob(out, { type: "audio/mpeg" }));
        }
        step();
      });
    });
  }

  // ------------------------------------------------------------ comparar dentro de una canción guardada
  var songCache = {};
  window.AUDIO_SONG = function (box, row, apiFn) {
    var st = songCache[row.id] = songCache[row.id] || { pos: 0, cmpSrc: null, busy: { msg: "Cargando los audios de la canción…" }, t: null, ns: null, dur: 0, err: null, loading: false };
    CUR = st;
    function draw() {
      if (!document.body.contains(box)) return;
      var a = row.audio, label = a.semis ? tonoLabel(a.semis).toLowerCase() : "";
      var kids = [];
      if (st.err) kids.push(h("div", { class: "note err" }, h("p", { text: st.err })));
      if (st.busy && !st.t) kids.push(h("div", { class: "au-busy", role: "status" }, h("b", { text: st.busy.msg }), st.busy.sub ? h("span", { text: st.busy.sub }) : null));
      if (st.t) kids.push(compare(st.t, st.ns, label));
      box.replaceChildren(h("div", { class: "au" }, kids));
    }
    repaint = draw;
    // notas de la partitura, en segundos de la grabación (se recalculan si se corrige la partitura)
    var a = row.audio;
    function notesNow() {
      var spb = 60 / (a.bpm || row.song.tempo || 80), tl = window.CORE.timeline(row.song), ns = [];
      tl.items.forEach(function (it) {
        var ps = (it.notes || []).map(function (n) { return window.CORE.parseNote(n); }).filter(Boolean); if (!ps.length) return;
        var d = (it.end - it.start) / ps.length;
        ps.forEach(function (p, ix) { ns.push({ t: (a.offset || 0) + (it.start + ix * d) * spb, d: d * spb * 0.95, m: p.midi }); });
      });
      return ns;
    }
    st.ns = notesNow();
    window.AUDIO_SONG_REFRESH = function () {
      st.ns = notesNow();
      if (playing && playing.cfg && playing.cfg.notes) { var k = playing.key, o = { from: now(), ab: playing.ab, split: playing.split }, side = playing.side, tr = playing.cfg.tracks; play(k, tr, st.ns, o); playing.cfg = { tracks: tr, notes: st.ns }; if (o.ab && side === "piano") swap(); }
      else if (CUR === st) draw();
    };
    draw();
    if (st.t || st.loading) return;
    st.loading = true;
    apiFn("audio").then(function (cfg) {
      var keys = Object.keys(a.tracks), done = 0;
      return Promise.all(keys.map(function (k) {
        return fetch(cfg.base + a.tracks[k]).then(function (r) { if (!r.ok) throw new Error("No se encuentra el audio (" + r.status + ")."); return r.arrayBuffer(); })
          .then(function (ab) { var OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext, oc = new OAC(2, SR, SR); return new Promise(function (ok, ko) { var pr = oc.decodeAudioData(ab, ok, function () { ko(new Error("No se puede leer el audio guardado.")); }); if (pr && pr.then) pr.then(ok, function () {}); }); })
          .then(function (b) { done++; st.busy.sub = done + " de " + keys.length; if (CUR === st) draw(); return [k, b]; });
      }));
    }).then(function (list) {
      var t = { orig: null, music: null, voz: null }, dur = 0;
      list.forEach(function (x) { var b = x[1], L = b.getChannelData(0), R = b.numberOfChannels > 1 ? b.getChannelData(1) : L; t[x[0]] = [L, R]; dur = Math.max(dur, b.duration); });
      if (!t.orig) t.orig = t.music || t.voz;
      st.t = t; st.dur = dur; st.busy = null; st.loading = false; if (CUR === st) draw();
    }).catch(function (e) { st.loading = false; st.busy = null; st.err = e.message; if (CUR === st) draw(); });
  };

  window.AUDIO_VIEW = function (view, helpers) { api = helpers; $root = view; CUR = S; repaint = function () { paint(); }; paint(); };
  window.AUDIO_STOP = stop;
  window.AUDIO_KIT = { mp3Blob: mp3Blob };
})();
