/* Cancionero de Papá — ayudas que comparten las pantallas de notas y karaokes (app.js añade api, toast y clave). */
window.CDP = {
  h: function (tag, attrs) {
    var e = document.createElement(tag);
    for (var k in attrs || {}) { var v = attrs[k]; if (v == null || v === false) continue; if (k === "class") e.className = v; else if (k === "text") e.textContent = v; else if (k.slice(0, 2) === "on") e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? "" : v); }
    function add(c) { if (c == null || c === false) return; if (Array.isArray(c)) c.forEach(add); else e.appendChild(typeof c === "string" ? document.createTextNode(c) : c); }
    for (var i = 2; i < arguments.length; i++) add(arguments[i]);
    return e;
  },
  load: function (k, d) { try { var v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } },
  store: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
};
