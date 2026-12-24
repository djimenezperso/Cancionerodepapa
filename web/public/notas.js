/* Cancionero de Papá — notas personales, en dos cuadernos: de música y de lo demás.
   Se guardan primero en el móvil y luego en el almacén privado; sin cobertura, se envían al volver. */
(function () {
  "use strict";
  var KEY = "cdp-notas", BORR = "cdp-notas-borrador", h = window.CDP.h, D = window.CDP;
  var notas = D.load(KEY, []), pidiendo = false, enviando = false, traidas = false, fallo = null, editando = null, abierta = null, borradas = {}, q = "", pinta = function () {};
  var CUADERNO = {
    musica: { titulo: "Notas de música", ayuda: "Tonos, acordes, canciones que buscar, enlaces…", vacio: "Aquí irán tus apuntes de música.", otro: "otras", mover: "Pasar a otras notas" },
    otras: { titulo: "Otras notas", ayuda: "Recados, ideas, teléfonos, lo que quieras…", vacio: "Aquí irá todo lo que no sea música.", otro: "musica", mover: "Pasar a notas de música" }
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

  function ficha(n, c) {
    if (borradas[n.id]) return h("li", { class: "nota ida" }, h("span", { text: "Nota borrada" }), h("button", { class: "btn small", type: "button", text: "Deshacer", onclick: function () { var v = borradas[n.id]; delete borradas[n.id]; var x = notas.find(function (y) { return y.id === n.id; }) || v; cambia(x, { borrada: false }); } }));
    if (editando === n.id) {
      var t = h("textarea", { class: "input", "aria-label": "Cambiar la nota", oninput: function () { crece(t); } }); t.value = n.texto;
      setTimeout(function () { crece(t); t.focus(); }, 0);
      return h("li", { class: "nota" }, t, h("div", { class: "nota-btns" },
        h("button", { class: "btn small primary", type: "button", text: "Guardar cambios", onclick: function () { var v = t.value.trim(); if (!v) { D.toast("La nota está vacía", true); return; } editando = null; if (v !== n.texto) cambia(n, { texto: v }); else pinta(); } }),
        h("button", { class: "btn small ghost", type: "button", text: "Cancelar", onclick: function () { editando = null; pinta(); } })));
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
    var c = CUADERNO[tipo], borr = D.load(BORR, {}), lista = h("div", {}), aviso = h("div", { "aria-live": "polite" });
    editando = abierta = null; borradas = {}; q = "";
    var ta = h("textarea", { class: "input", id: "nota-nueva", placeholder: c.ayuda, oninput: function () { crece(ta); borr[tipo] = ta.value; D.store(BORR, borr); } }); ta.value = borr[tipo] || "";
    var buscar = h("input", { class: "input", type: "search", placeholder: "Buscar en estas notas", "aria-label": "Buscar en estas notas", oninput: function (e) { q = e.target.value; pinta(); } });
    pinta = function () {
      if (!document.body.contains(lista) && lista.dataset.puesta) return;
      aviso.replaceChildren.apply(aviso, fallo ? [h("div", { class: "note err" }, h("p", { text: pendientes().length ? "Hay " + pendientes().length + (pendientes().length === 1 ? " nota guardada" : " notas guardadas") + " en este aparato sin enviar todavía. " + fallo : fallo }), h("p", {}, h("button", { class: "btn small", type: "button", text: "Probar otra vez", onclick: traer })))] : []);
      if (editando && lista.querySelector("textarea")) { if (notas.some(function (n) { return n.id === editando && !n.borrada; }) && lista.querySelector("textarea") === document.activeElement) return; }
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
        h("label", { for: "nota-nueva", class: "lede", text: "Escribe o dicta una nota" }), ta, h("button", { class: "btn primary", type: "submit", text: "Guardar la nota" })),
      aviso, buscar, lista));
    lista.dataset.puesta = "1"; crece(ta); pinta(); traer();
  };
  window.NOTAS_SALIR = function () { if (!pendientes().length) { notas = []; traidas = false; try { localStorage.removeItem(KEY); localStorage.removeItem(BORR); } catch (e) {} } };
})();
