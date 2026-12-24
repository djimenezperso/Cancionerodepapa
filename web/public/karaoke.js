/* Cancionero de Papá — karaokes: se elige la canción comprada o descargada, se le mejora el sonido
   en el propio aparato (mejora-worker.js), se compara con la original y se guarda para toda la casa. */
(function () {
  "use strict";
  var SR = 44100, TROZO = 3500000, h = window.CDP.h, D = window.CDP, A = window.AUDIO_KIT;
  var S = { archivo: null, tipo: "", nombre: "", id: null, orig: null, mejor: null, estilo: "natural", busy: null, err: null, lista: null, listaErr: null, pos: 0, lado: "mejor", guardado: false, abierto: null };
  var ESTILOS = [["natural", "Natural", "Corrige solo lo que le falta"], ["cuerpo", "Más cuerpo", "Más graves y calidez"], ["brillo", "Más claridad", "Más agudos y detalle"], ["cantar", "Para cantar", "Deja hueco a la voz"]];
  var worker = null, seq = 0, ctx = null, son = null, $v = null, vez = 0;
  function tiempo(s) { s = Math.max(0, Math.floor(s)); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); }
  function enPantalla() { return $v && /^#\/(mejorar|karaokes)/.test(location.hash); }
  function falla(e) { S.busy = null; S.err = e.message || String(e); pinta(); }

  // ------------------------------------------------------------ escuchar: antes y ahora van a la vez y solo se oye una
  function parar(quieto) { if (son) { S.pos = ahora(); clearTimeout(son.fin); son.src.forEach(function (x) { try { x.stop(); } catch (e) {} }); son.m.disconnect(); son = null; } if (!quieto) pinta(); }
  function ahora() { return son ? Math.min(S.orig.dur, son.desde + Math.max(0, ctx.currentTime - son.t0)) : S.pos; }
  function sonar() {
    parar(true);
    try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch (e) {} // iPhone: que suene aunque esté en silencio
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)(); if (ctx.state !== "running") ctx.resume();
    if (S.pos >= S.orig.dur - 0.5) S.pos = 0;
    var m = ctx.createGain(), t0 = ctx.currentTime + 0.12, g = {}, src = []; m.connect(ctx.destination);
    [["antes", S.orig], ["mejor", S.mejor]].forEach(function (x) {
      if (!x[1].buf) { var b = ctx.createBuffer(2, x[1].L.length, SR); b.getChannelData(0).set(x[1].L); b.getChannelData(1).set(x[1].R); x[1].buf = b; }
      var s = ctx.createBufferSource(); g[x[0]] = ctx.createGain(); g[x[0]].gain.value = S.lado === x[0] ? 1 : 0; s.buffer = x[1].buf; s.connect(g[x[0]]); g[x[0]].connect(m); s.start(t0, S.pos); src.push(s);
    });
    son = { m: m, g: g, src: src, t0: t0, desde: S.pos, fin: setTimeout(function () { parar(true); S.pos = 0; pinta(); }, (S.orig.dur - S.pos + 0.3) * 1000) };
    pinta(); late();
  }
  function late() { if (!son) return; var r = document.getElementById("ka-pos"), c = document.getElementById("ka-reloj"); if (r && !r.matches(":active")) r.value = Math.floor(ahora()); if (c) c.textContent = tiempo(ahora()) + " de " + tiempo(S.orig.dur); requestAnimationFrame(late); }
  function lado(l) { S.lado = l; if (son) { ["antes", "mejor"].forEach(function (k) { son.g[k].gain.setTargetAtTime(k === l ? 1 : 0, ctx.currentTime, 0.02); }); } pinta(); }

  // ------------------------------------------------------------ abrir y mejorar
  function descifra(ab) { return new Promise(function (ok, ko) { var oc = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(2, SR, SR), mal = function () { ko(new Error("No se puede leer este archivo. Prueba con otro formato, mejor mp3.")); }, p = oc.decodeAudioData(ab, ok, mal); if (p && p.then) p.then(ok, mal); }); }
  function abrir(blob, nombre, id) {
    parar(true); var yo = ++vez;
    if (worker) { worker.terminate(); worker = null; }
    S.archivo = blob; S.tipo = blob.type || ""; S.nombre = nombre; S.id = id || Date.now().toString(36) + Math.random().toString(36).slice(2, 7); S.orig = S.mejor = null; S.pos = 0; S.err = null; S.guardado = false; S.lado = "mejor";
    if (blob.size > 80e6) { S.archivo = null; falla(new Error("El archivo pesa demasiado (más de 80 MB).")); return; }
    S.busy = { msg: "Abriendo la canción…" }; pinta(); window.scrollTo(0, 0);
    blob.arrayBuffer().then(descifra).then(function (b) {
      if (yo !== vez) return;
      if (b.duration > 900) throw new Error("Dura más de 15 minutos. Tiene que ser una sola canción.");
      var L = b.getChannelData(0), R = b.numberOfChannels > 1 ? b.getChannelData(1) : L; S.orig = { L: L, R: R, dur: b.duration }; mejora(S.estilo);
    }).catch(function (e) { if (yo === vez) falla(e); });
  }
  function mejora(estilo) {
    var suena = !!son; parar(true); S.estilo = estilo; S.err = null; S.guardado = false; S.busy = { msg: "Mejorando el sonido…", f: 0 }; pinta();
    if (!worker) worker = new Worker("mejora-worker.js?v=3");
    var id = ++seq, L = S.orig.L.slice(), R = S.orig.R.slice();
    worker.onerror = function () { worker = null; falla(new Error("No se ha podido mejorar. Cierra otras pestañas y prueba otra vez.")); };
    worker.onmessage = function (ev) {
      var d = ev.data; if (d.id !== seq) return;
      if (d.avance != null) { S.busy = { msg: "Mejorando el sonido…", f: d.avance }; pinta(); return; }
      if (d.error) { falla(new Error(d.error)); return; }
      S.mejor = d.ok; S.busy = null; S.lado = "mejor"; if (suena) sonar(); else pinta();
    };
    worker.postMessage({ id: id, L: L, R: R, sr: SR, estilo: estilo }, [L.buffer, R.buffer]);
  }
  function mp3() { // el mp3 mejorado, una sola vez por versión
    if (S.mejor.mp3) return Promise.resolve(S.mejor.mp3);
    var m = S.mejor; S.busy = { msg: "Preparando el mp3…", f: 0 }; pinta();
    return A.mp3Blob(m.L, m.R, 192, function (f) { S.busy = { msg: "Preparando el mp3…", f: f }; pinta(); }).then(function (b) { m.mp3 = b; S.busy = null; pinta(); return b; });
  }
  function nombreArchivo(n) { return (n || "karaoke").replace(/[\\/:*?"<>|]+/g, " ").trim() + " (mejorada).mp3"; }
  function bajar(b, n) { var a = h("a", { href: URL.createObjectURL(b), download: nombreArchivo(n) }); document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 20000); }
  function compartir(b, n) {
    var f = new File([b], nombreArchivo(n), { type: "audio/mpeg" });
    if (navigator.canShare && navigator.canShare({ files: [f] })) navigator.share({ files: [f] }).catch(function (e) { if (e.name === "NotAllowedError") D.toast("Ya está listo: toca Compartir otra vez"); else if (e.name !== "AbortError") bajar(b, n); });
    else bajar(b, n);
  }
  var movil = !!(navigator.canShare && window.File && navigator.canShare({ files: [new File(["x"], "x.mp3", { type: "audio/mpeg" })] }));

  // ------------------------------------------------------------ guardar
  function pide(q, o) { o = o || {}; o.headers = Object.assign({ "x-clave": encodeURIComponent(D.clave()) }, o.headers || {}); return fetch("/api/karaoke" + q, o).catch(function () { throw new Error("No hay conexión con el servidor."); }).then(function (r) { if (r.ok) return r; return r.json().catch(function () { return {}; }).then(function (j) { throw new Error(j.error || "Error " + r.status); }); }); }
  function sube(blob, id, cual, hecho) {
    var total = Math.ceil(blob.size / TROZO), n = 0;
    function uno() { if (n >= total) return Promise.resolve(total); return pide("?id=" + id + "&cual=" + cual + "&n=" + n, { method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: blob.slice(n * TROZO, (n + 1) * TROZO) }).then(function () { n++; hecho(); return uno(); }); }
    return uno();
  }
  function guardar() {
    parar(true); S.err = null; var m = S.mejor, orig = S.archivo, id = S.id, estilo = S.estilo;
    mp3().then(function (b) {
      var va = 0, todo = Math.ceil(b.size / TROZO) + Math.ceil(orig.size / TROZO), prog = function () { S.busy = { msg: "Guardando…", f: va++ / todo }; pinta(); }; prog();
      return sube(orig, id, "antes", prog).then(function (na) { return sube(b, id, "mejor", prog).then(function (nm) {
        return D.api("karaoke", { method: "POST", body: { karaoke: { id: id, nombre: S.nombre, estilo: estilo, dur: S.orig.dur, tipo: S.tipo, antes: na, mejor: nm } } });
      }); });
    }).then(function (j) { S.busy = null; S.guardado = m === S.mejor; S.lista = [j.karaoke].concat((S.lista || []).filter(function (x) { return x.id !== j.karaoke.id; })); if (S.abierto && S.abierto.id === j.karaoke.id) S.abierto = null; D.toast("Canción guardada"); pinta(); }).catch(falla);
  }
  function lista() { D.api("karaoke").then(function (j) { S.lista = j.karaokes; S.listaErr = null; }).catch(function (e) { S.listaErr = e.message; }).then(pinta); }
  function baja(k, cual) { return pide("?id=" + k.id + "&cual=" + cual).then(function (r) { return r.blob(); }); }
  function escucharGuardado(k) {
    parar(true); if (S.abierto && S.abierto.id === k.id) { cierra(); pinta(); return; }
    cierra(); var a = S.abierto = { id: k.id, url: null, blob: null }; pinta();
    baja(k, "mejor").then(function (b) { if (S.abierto !== a) return; a.blob = b; a.url = URL.createObjectURL(b); pinta(); }).catch(function (e) { if (S.abierto === a) S.abierto = null; D.toast(e.message, true); pinta(); });
  }
  function cierra() { if (S.abierto && S.abierto.url) URL.revokeObjectURL(S.abierto.url); S.abierto = null; }

  // ------------------------------------------------------------ pantalla
  function pinta() {
    if (!enPantalla()) return;
    var foco = document.activeElement && document.activeElement.id, off = S.busy ? true : null, out = [h("h1", { style: "font-size:34px", text: "Mejorar canciones" }),
      h("p", { class: "lede", text: "Elige una canción que hayas comprado o descargado, karaoke o no, y le mejoramos el sonido. Vale mp3, mp4 y casi cualquier otro." })];
    if (S.err) out.push(h("div", { class: "note err", role: "alert" }, h("p", { text: S.err })));
    var inp = h("input", { type: "file", accept: "audio/*,video/*,.mp3,.mp4,.m4a,.wav,.flac", disabled: off, onchange: function (e) { var f = e.target.files[0]; if (f) { cierra(); abrir(f, f.name.replace(/\.[^.]+$/, "").replace(/_+/g, " ").trim()); } } });
    var tarjeta = h("section", { class: "au-card" });
    if (!S.archivo) tarjeta.append(h("label", { class: "btn primary au-pick ka-elige" }, inp, "Elegir una canción"));
    else tarjeta.append(h("div", { class: "field" }, h("label", { for: "ka-n", text: "Nombre de la canción" }), h("input", { class: "input", id: "ka-n", value: S.nombre, oninput: function (e) { S.nombre = e.target.value; if (S.guardado) { S.guardado = false; } } })));
    if (S.busy) tarjeta.append(h("div", { class: "au-busy", role: "status" }, h("b", { text: S.busy.msg }), h("div", { class: "au-bar" }, h("i", { style: "width:" + Math.round((S.busy.f || 0) * 100) + "%" }))));
    if (S.mejor && S.orig) {
      tarjeta.append(h("fieldset", { class: "ka-est" }, h("legend", { text: "Cómo quieres que suene" }), h("div", { class: "ka-grid" }, ESTILOS.map(function (e) {
        return h("button", { type: "button", class: "ka-op" + (S.estilo === e[0] ? " on" : ""), "aria-pressed": S.estilo === e[0] ? "true" : "false", disabled: off, onclick: function () { if (S.estilo !== e[0]) mejora(e[0]); } }, h("b", { text: e[1] }), h("span", { text: e[2] }));
      }))));
      tarjeta.append(h("div", { class: "ka-play" },
        h("div", { class: "ka-ab", role: "group", "aria-label": "Qué versión se oye" }, [["antes", "Como estaba"], ["mejor", "Mejorada"]].map(function (x) { return h("button", { type: "button", class: S.lado === x[0] ? "on" : null, "aria-pressed": S.lado === x[0] ? "true" : "false", text: x[1], onclick: function () { lado(x[0]); } }); })),
        h("button", { class: "btn ka-son", type: "button", disabled: off, text: son ? "Parar" : "Escuchar", onclick: function () { if (son) parar(); else sonar(); } }),
        h("input", { type: "range", id: "ka-pos", class: "au-range", min: 0, max: Math.floor(S.orig.dur), step: 1, value: Math.floor(ahora()), "aria-label": "Momento de la canción", onchange: function (e) { var iba = !!son; parar(true); S.pos = +e.target.value; if (iba) sonar(); else pinta(); } }),
        h("span", { id: "ka-reloj", class: "ka-reloj", text: tiempo(ahora()) + " de " + tiempo(S.orig.dur) })));
      if (S.mejor.notas.length) tarjeta.append(h("ul", { class: "ka-notas" }, S.mejor.notas.map(function (t) { return h("li", { text: t }); })));
      tarjeta.append(h("div", { class: "ka-dos" },
        h("button", { class: "btn primary", type: "button", disabled: S.busy || S.guardado ? true : null, text: S.guardado ? "Guardada" : "Guardar", onclick: guardar }),
        h("button", { class: "btn", type: "button", disabled: off, text: movil ? "Compartir" : "Descargar", onclick: function () { var n = S.nombre; mp3().then(function (b) { compartir(b, n); }).catch(falla); } })));
    }
    if (S.archivo) tarjeta.append(h("label", { class: "btn ghost au-pick ka-elige", style: "margin-top:12px" }, inp, "Elegir otra canción"));
    out.push(tarjeta, h("h2", {}, "Canciones guardadas", S.lista ? h("span", { class: "count", text: String(S.lista.length) }) : null));
    if (S.listaErr) out.push(h("div", { class: "note err" }, h("p", { text: S.listaErr }), h("p", {}, h("button", { class: "btn small", type: "button", text: "Probar otra vez", onclick: lista }))));
    else if (!S.lista) out.push(h("p", { class: "empty", text: "Buscando las canciones…" }));
    else if (!S.lista.length) out.push(h("p", { class: "empty", text: "Todavía no hay ninguna. Las que guardes las veréis todos aquí." }));
    else out.push(h("ul", { class: "setlist" }, S.lista.map(fila)));
    $v.replaceChildren(h("div", { class: "wrap" }, out));
    if (foco) { var f = document.getElementById(foco); if (f) { f.focus(); if (foco === "ka-n") f.setSelectionRange(f.value.length, f.value.length); } }
  }
  function fila(k) {
    var ab = S.abierto && S.abierto.id === k.id ? S.abierto : null, est = ESTILOS.find(function (e) { return e[0] === k.estilo; });
    var li = h("li", {}, h("div", { class: "ka-fila" }, h("div", {}, h("span", { class: "tt", text: k.nombre }), h("span", { class: "ka-meta", text: tiempo(k.dur) + (est ? " · " + est[1] : "") + " · " + new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short" }).format(k.fecha) })),
      h("button", { class: "btn small" + (ab ? " on" : ""), type: "button", "aria-expanded": ab ? "true" : "false", text: ab ? "Cerrar" : "Abrir", onclick: function () { escucharGuardado(k); } })));
    if (ab && !ab.url) li.append(h("p", { class: "lede ka-carga", role: "status", text: "Trayendo la canción…" }));
    if (ab && ab.url) {
      if (!ab.el) ab.el = h("audio", { controls: true, src: ab.url, class: "ka-audio", "aria-label": k.nombre });
      li.append(ab.el, h("div", { class: "ka-tres" },
        h("button", { class: "btn small", type: "button", text: movil ? "Compartir" : "Descargar", onclick: function () { compartir(ab.blob, k.nombre); } }),
        h("button", { class: "btn small", type: "button", disabled: S.busy ? true : null, text: "Cambiar sonido", onclick: function () {
          S.busy = { msg: "Trayendo la original…" }; pinta();
          baja(k, "antes").then(function (b) { cierra(); S.estilo = k.estilo || "natural"; abrir(new Blob([b], { type: b.type }), k.nombre, k.id); }).catch(falla);
        } }),
        h("button", { class: "btn small danger", type: "button", text: ab.seguro ? "¿Seguro? Borrar" : "Borrar", onclick: function () {
          if (!ab.seguro) { ab.seguro = true; pinta(); return; }
          D.api("karaoke?id=" + k.id, { method: "DELETE" }).then(function () { cierra(); S.lista = S.lista.filter(function (x) { return x.id !== k.id; }); if (S.id === k.id) S.guardado = false; D.toast("Borrado"); pinta(); }).catch(function (e) { D.toast(e.message, true); });
        } })));
    }
    return li;
  }
  window.KARAOKE_VIEW = function (view) { $v = view; pinta(); lista(); };
  window.KARAOKE_STOP = function () { if (son) parar(true); cierra(); };
})();
