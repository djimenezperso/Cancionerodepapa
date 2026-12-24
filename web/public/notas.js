/* Cancionero de Papá — notas personales, en dos cuadernos: de música y de lo demás.
   Se guardan primero en el móvil y luego en el almacén privado; sin cobertura, se envían al volver. */
(function () {
  "use strict";
  var KEY = "cdp-notas", BORR = "cdp-notas-borrador", h = window.CDP.h, D = window.CDP;
  var notas = D.load(KEY, []), pidiendo = false, enviando = false, traidas = false, fallo = null, editando = null, abierta = null, borradas = {}, q = "", pinta = function () {};
  var CUADERNO = {
    musica: { titulo: "Notas de música", ayuda: "Tonos, acordes, canciones que buscar, enlaces…", vacio: "Aquí irán tus apuntes de música.", otro: "otras", mover: "Pasar a personales" },
    otras: { titulo: "Notas personales", ayuda: "Recados, ideas, teléfonos, lo que quieras…", vacio: "Aquí irá todo lo que no sea música.", otro: "musica", mover: "Pasar a música" }
  };
  function guardaLocal() { D.store(KEY, notas); }
  function pendientes() { return notas.filter(function (n) { return n.pend; }); }
  function enviar() { // de una en una, en orden
    if (enviando) return; var n = pendientes()[0]; if (!n) return;
    enviando = true; var ver = n.cambiada;
    D.api("notas", { method: "POST", body: { nota: n } }).then(function () {
      fallo = null; enviando = false;
      var hoy = notas.find(function (x) { return x.id === n.id; });
      if (hoy && hoy.cambiada === ver) { if (hoy.borrada) notas = notas.filter(function (x) { return x !== hoy; }); else delete hoy.pend; }
      guardaLocal(); pinta(); enviar();
    }).catch(function (e) { enviando = false; fallo = e.message; pinta(); });
  }
  function traer() {
    if (pidiendo) return; pidiendo = true;
    D.api("notas").then(function (j) {
      var mias = {}; notas.forEach(function (n) { if (n.pend) mias[n.id] = n; });
      notas = j.notas.filter(function (n) { return !mias[n.id]; }).concat(Object.keys(mias).map(function (k) { return mias[k]; }));
      traidas = true; fallo = null; guardaLocal();
    }).catch(function (e) { fallo = e.message; }).then(function () { pidiendo = false; pinta(); if (!fallo) enviar(); });
  }
  function cambia(n, datos) {
    Object.assign(n, datos); n.cambiada = Math.max(Date.now(), (n.cambiada || 0) + 1); n.pend = true;
    if (notas.indexOf(n) < 0) notas.push(n);
    guardaLocal(); pinta(); enviar();
  }
  window.addEventListener("online", enviar);
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible" && /^#\/notas/.test(location.hash) && D.clave()) traer(); });

  function conEnlaces(t) { // las direcciones se pueden tocar
    var out = [], re = /https?:\/\/[^\s<>"]+/g, m, i = 0;
    while ((m = re.exec(t))) { var u = m[0].replace(/[.,;:!?)]+$/, ""); if (m.index > i) out.push(t.slice(i, m.index)); out.push(h("a", { href: u, target: "_blank", rel: "noopener noreferrer", text: u.replace(/^https?:\/\/(www\.)?/, "") })); i = m.index + u.length; re.lastIndex = i; }
    if (i < t.length) out.push(t.slice(i)); return out;
  }
  function dia(ms) {
    var d = new Date(ms), hoy = new Date(), ayer = new Date(); ayer.setDate(hoy.getDate() - 1);
    if (d.toDateString() === hoy.toDateString()) return "Hoy"; if (d.toDateString() === ayer.toDateString()) return "Ayer";
    var t = new Intl.DateTimeFormat("es-ES", { weekday: "long", day: "numeric", month: "long", year: d.getFullYear() === hoy.getFullYear() ? undefined : "numeric" }).format(d); return t.charAt(0).toUpperCase() + t.slice(1);
  }
  var hora = new Intl.DateTimeFormat("es-ES", { hour: "2-digit", minute: "2-digit" });
  function crece(t) { t.style.height = "auto"; t.style.height = Math.min(420, t.scrollHeight + 2) + "px"; }

  // ------------------------------------------------------------ dictar: se graba, se pasa a texto y se añade a lo escrito
  // Primero con el reconocimiento de voz del propio móvil; si no lo tiene o no deja, se graba y lo pasa a texto el servidor.
  var grab = null, MAX_SEG = 240, Voz = window.SpeechRecognition || window.webkitSpeechRecognition, vozFalla = false;
  function sueltaMicro() { if (grab && grab.voz) { var v = grab; grab = null; v.cancelado = true; try { v.voz.abort(); } catch (e) {} return; } if (grab) { grab.cancelado = true; clearInterval(grab.reloj); try { grab.rec.stop(); } catch (e) {} grab.st.getTracks().forEach(function (t) { t.stop(); }); grab = null; } }
  function dictado(ta) {
    var caja = h("div", { class: "dicta", "aria-live": "polite" }), audio = null, pidiendoMicro = false;
    var puede = navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder;
    function boton(txt, fn, cls) { return h("button", { class: "btn dicta-b" + (cls || ""), type: "button", onclick: fn }, h("span", { class: "dicta-p", "aria-hidden": "true" }), txt); }
    function reposo(msg) {
      caja.replaceChildren(boton("Dictar la nota", empezar)); if (msg) caja.prepend(h("p", { class: "note err", text: msg }));
      if (audio) caja.append(h("button", { class: "btn small", type: "button", text: "Probar otra vez con lo que has dicho", onclick: function () { pasar(); } }));
    }
    function anade(t) { t = t.trim(); if (!t) return; ta.value = (ta.value.trim() ? ta.value.replace(/\s+$/, "") + "\n" : "") + t.charAt(0).toUpperCase() + t.slice(1); ta.dispatchEvent(new Event("input")); }
    function empezar() { if (Voz && !vozFalla) conMovil(); else grabar(); }
    function conMovil() { // frase a frase: cada pausa cierra una y se abre otra, hasta que toca Terminar
      sueltaMicro(); audio = null;
      var g = grab = { voz: null, cancelado: false }, dicho = "", ahora = "", fin = false, vacias = 0, error = null, vivo = h("p", { class: "dicta-vivo", text: "Te escucho. Toca el botón cuando acabes." });
      function pintaVivo() { var t = (dicho + " " + ahora).trim(); if (t) vivo.textContent = t; }
      function cierra() { if (grab === g) grab = null; if (g.cancelado) return; dicho = (dicho + " " + ahora).trim(); ahora = ""; if (!dicho && error) { vozFalla = true; reposo("El móvil no ha podido escuchar. Toca otra vez y lo hacemos grabando."); return; } if (!dicho) { reposo("No se ha oído nada. Prueba más cerca del micrófono."); return; } anade(dicho); reposo(); }
      function frase() {
        var v = g.voz = new Voz(), oido = false; v.lang = "es-ES"; v.interimResults = true; v.continuous = false; v.maxAlternatives = 1;
        v.onresult = function (e) { var t = ""; for (var i = 0; i < e.results.length; i++) t += e.results[i][0].transcript + " "; ahora = t.trim(); oido = !!ahora; pintaVivo(); };
        v.onerror = function (e) { if (e.error === "no-speech" || e.error === "aborted") return; fin = true; if (e.error === "not-allowed" && !window.matchMedia("(display-mode: standalone)").matches && !navigator.standalone) { g.cancelado = true; if (grab === g) grab = null; reposo("El micrófono no tiene permiso. Actívalo para esta página en los ajustes del móvil."); return; } error = e.error; };
        v.onend = function () {
          if (g.cancelado) return; dicho = (dicho + " " + ahora).trim(); ahora = ""; vacias = oido ? 0 : vacias + 1;
          if (fin || vacias >= 3) { cierra(); return; }
          try { frase(); } catch (e) { cierra(); }
        };
        v.start();
      }
      caja.replaceChildren(boton("Terminar", function () { fin = true; try { g.voz.stop(); } catch (e) {} setTimeout(function () { if (grab === g) { cierra(); g.cancelado = true; } }, 2500); }, " on"), vivo);
      try { frase(); } catch (e) { grab = null; vozFalla = true; grabar(); }
    }
    function grabar() {
      if (pidiendoMicro) return; if (!puede) { reposo("Este aparato no deja usar el micrófono aquí."); return; }
      sueltaMicro(); audio = null;
      navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }).then(function (st) {
        pidiendoMicro = false;
        if (!document.body.contains(caja)) { st.getTracks().forEach(function (t) { t.stop(); }); return; }
        var tipo = ["audio/webm", "audio/mp4", "audio/ogg"].find(function (t) { return MediaRecorder.isTypeSupported(t); }) || "";
        var rec = new MediaRecorder(st, Object.assign({ audioBitsPerSecond: 32000 }, tipo ? { mimeType: tipo } : {})), trozos = [], t0 = Date.now();
        var g = grab = { rec: rec, st: st, cancelado: false };
        rec.ondataavailable = function (e) { if (e.data.size) trozos.push(e.data); };
        rec.onstop = function () {
          clearInterval(g.reloj); st.getTracks().forEach(function (t) { t.stop(); }); if (grab === g) grab = null; if (g.cancelado) return;
          if (Date.now() - t0 < 700) { reposo("Ha sido muy corto. Toca, habla y vuelve a tocar al acabar."); return; }
          audio = new Blob(trozos, { type: (rec.mimeType || tipo || "audio/webm").split(";")[0] }); pasar();
        };
        rec.start(1000);
        var b = boton("Terminar · 0:00", function () { rec.stop(); }, " on"); caja.replaceChildren(b, h("p", { class: "lede", text: "Te escucho. Toca el botón cuando acabes." }));
        g.reloj = setInterval(function () { var s = Math.floor((Date.now() - t0) / 1000); b.lastChild.textContent = "Terminar · " + Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); if (s >= MAX_SEG && rec.state === "recording") rec.stop(); }, 250);
      }).catch(function (e) { pidiendoMicro = false; reposo(e && e.name === "NotAllowedError" ? "El micrófono no tiene permiso. Actívalo para esta página en los ajustes del móvil." : "No se ha podido abrir el micrófono."); });
    }
    function pasar() {
      caja.replaceChildren(h("p", { class: "dicta-w", role: "status", text: "Pasando a texto lo que has dicho…" })); ta.dataset.dictando = "1";
      fetch("/api/dictar?tipo=" + encodeURIComponent(audio.type), { method: "POST", headers: { "x-clave": encodeURIComponent(D.clave()), "Content-Type": "application/octet-stream" }, body: audio })
        .catch(function () { throw new Error("No hay conexión."); })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.error || "No se ha podido pasar a texto (" + r.status + ")."); return j.texto; }); })
        .then(function (t) { delete ta.dataset.dictando; audio = null; if (!t) { reposo("No se ha oído nada. Prueba más cerca del micrófono."); return; } anade(t); reposo(); })
        .catch(function (e) { delete ta.dataset.dictando; reposo(e.message); });
    }
    if (!puede && !Voz) return null;
    reposo(); return caja;
  }

  function ficha(n, c) {
    if (borradas[n.id]) return h("li", { class: "nota ida" }, h("span", { text: "Nota borrada" }), h("button", { class: "btn small", type: "button", text: "Deshacer", onclick: function () { var v = borradas[n.id]; delete borradas[n.id]; var x = notas.find(function (y) { return y.id === n.id; }) || v; cambia(x, { borrada: false }); } }));
    if (editando === n.id) {
      var t = h("textarea", { class: "input", "aria-label": "Cambiar la nota", oninput: function () { crece(t); } }); t.value = n.texto;
      setTimeout(function () { crece(t); t.focus(); }, 0);
      return h("li", { class: "nota" }, t, dictado(t), h("div", { class: "nota-btns" },
        h("button", { class: "btn small primary", type: "button", text: "Guardar cambios", onclick: function () { var v = t.value.trim(); if (!v) { D.toast("La nota está vacía", true); return; } sueltaMicro(); editando = null; if (v !== n.texto) cambia(n, { texto: v }); else pinta(); } }),
        h("button", { class: "btn small ghost", type: "button", text: "Cancelar", onclick: function () { sueltaMicro(); editando = null; pinta(); } })));
    }
    return h("li", { class: "nota" + (n.fijada ? " fija" : "") },
      h("p", { class: "nota-t" }, conEnlaces(n.texto)),
      h("div", { class: "nota-pie" }, h("span", { text: (n.fijada ? "Arriba siempre · " + dia(n.creada) + ", " : "") + hora.format(n.creada) + (n.pend ? " · sin enviar" : "") }),
        h("button", { class: "btn small ghost", type: "button", "aria-expanded": abierta === n.id ? "true" : "false", text: abierta === n.id ? "Cerrar" : "Opciones", onclick: function () { abierta = abierta === n.id ? null : n.id; pinta(); } }),
        abierta !== n.id ? null : h("div", { class: "nota-btns" },
          h("button", { class: "btn small", type: "button", text: "Cambiar", onclick: function () { abierta = null; editando = n.id; pinta(); } }),
          h("button", { class: "btn small", type: "button", text: "Copiar", onclick: function () { (navigator.clipboard ? navigator.clipboard.writeText(n.texto) : Promise.reject()).then(function () { D.toast("Copiada"); }, function () { D.toast("No se ha podido copiar", true); }); } }),
          h("button", { class: "btn small", type: "button", text: n.fijada ? "Quitar de arriba" : "Poner arriba", onclick: function () { abierta = null; cambia(n, { fijada: !n.fijada }); } }),
          h("button", { class: "btn small", type: "button", text: c.mover, onclick: function () { abierta = null; cambia(n, { tipo: c.otro }); D.toast("Cambiada de cuaderno"); } }),
          h("button", { class: "btn small danger ancho", type: "button", text: "Borrar", onclick: function () { borradas[n.id] = n; cambia(n, { borrada: true }); } }))));
  }

  window.NOTAS_VIEW = function (view, tipo) {
    sueltaMicro();
    var c = CUADERNO[tipo], borr = D.load(BORR, {}), lista = h("div", {}), aviso = h("div", { "aria-live": "polite" });
    editando = abierta = null; borradas = {}; q = "";
    var ta = h("textarea", { class: "input", id: "nota-nueva", placeholder: c.ayuda, oninput: function () { crece(ta); borr[tipo] = ta.value; D.store(BORR, borr); } }); ta.value = borr[tipo] || "";
    var buscar = h("input", { class: "input", type: "search", placeholder: "Buscar en estas notas", "aria-label": "Buscar en estas notas", oninput: function (e) { q = e.target.value; pinta(); } });
    pinta = function () {
      if (!document.body.contains(lista) && lista.dataset.puesta) return;
      aviso.replaceChildren.apply(aviso, fallo ? [h("div", { class: "note err" }, h("p", { text: pendientes().length ? "Hay " + pendientes().length + (pendientes().length === 1 ? " nota guardada" : " notas guardadas") + " en este aparato sin enviar todavía. " + fallo : fallo }), h("p", {}, h("button", { class: "btn small", type: "button", text: "Probar otra vez", onclick: traer })))] : []);
      if (editando && lista.querySelector("textarea")) { if (notas.some(function (n) { return n.id === editando && !n.borrada; })) return; }
      var b = q.trim().toLowerCase();
      var mias = notas.concat(Object.keys(borradas).map(function (k) { return borradas[k]; }).filter(function (n) { return notas.indexOf(n) < 0 && !notas.some(function (x) { return x.id === n.id; }); }))
        .filter(function (n) { return n.tipo === tipo && (!n.borrada || borradas[n.id]) && (!b || n.texto.toLowerCase().indexOf(b) >= 0); })
        .sort(function (x, y) { return (y.fijada ? 1 : 0) - (x.fijada ? 1 : 0) || y.creada - x.creada; });
      var total = notas.filter(function (n) { return n.tipo === tipo && !n.borrada; }).length; buscar.hidden = total < 4 && !q;
      var out = [], ult = null, ul = null;
      mias.forEach(function (n) { var d = n.fijada ? "Arriba siempre" : dia(n.creada); if (d !== ult) { ult = d; ul = h("ul", { class: "notas" }); out.push(h("h2", { class: "nota-dia", text: d }), ul); } ul.append(ficha(n, c)); });
      if (!mias.length) out.push(h("p", { class: "empty", text: b ? "Ninguna nota lleva eso." : !traidas && !fallo ? "Abriendo tus notas…" : c.vacio }));
      lista.replaceChildren.apply(lista, out);
    };
    view.replaceChildren(h("div", { class: "wrap" }, h("h1", { style: "font-size:34px", text: c.titulo }),
      h("form", { class: "nota-form", onsubmit: function (e) { e.preventDefault(); var v = ta.value.trim(); if (!v) { ta.focus(); return; } var t = Date.now(); ta.value = ""; crece(ta); borr[tipo] = ""; D.store(BORR, borr); cambia({ id: t.toString(36) + Math.random().toString(36).slice(2, 7) }, { tipo: tipo, texto: v, creada: t }); } },
        h("label", { for: "nota-nueva", class: "lede", text: "Escribe la nota o dila en voz alta" }), ta, dictado(ta), h("button", { class: "btn primary", type: "submit", text: "Guardar la nota" })),
      aviso, buscar, lista));
    lista.dataset.puesta = "1"; crece(ta); pinta(); traer();
  };
  window.NOTAS_PARAR = sueltaMicro;
  window.NOTAS_SALIR = function () { if (!pendientes().length) { notas = []; traidas = false; try { localStorage.removeItem(KEY); localStorage.removeItem(BORR); } catch (e) {} } };
})();
