/* Barovia – Fernsteuerung für die Spielleitung (Handy/Laptop). Speichert den Zustand im Worker. */
(function () {
  'use strict';
  var B = window.Barovia;
  var $ = function (id) { return document.getElementById(id); };
  var pw = '', state = B.blank();

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function getPw() { try { return sessionStorage.getItem('gb-admin') || localStorage.getItem('barovia-dm') || ''; } catch (e) { return ''; } }
  function setPw(p, keep) {
    try { sessionStorage.setItem('gb-admin', p); if (keep) localStorage.setItem('barovia-dm', p); } catch (e) {}
  }
  function clearPw() { try { sessionStorage.removeItem('gb-admin'); localStorage.removeItem('barovia-dm'); } catch (e) {} }

  // ---------- Anmelden ----------
  function check(p) {
    return fetch(window.GB_API + '/admin/check', { headers: { 'Authorization': 'Bearer ' + p } }).then(function (r) { return r.ok; });
  }
  $('login').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var p = this.elements.pw.value, keep = this.elements.keep.checked;
    $('login-err').textContent = '';
    check(p).then(function (ok) {
      if (!ok) { $('login-err').textContent = 'Passwort stimmt nicht.'; return; }
      pw = p; setPw(p, keep); start();
    }).catch(function () { $('login-err').textContent = 'Server nicht erreichbar.'; });
  });
  $('logout').addEventListener('click', function () { clearPw(); location.reload(); });

  function start() {
    $('login').hidden = true; $('app').hidden = false;
    B.get().then(function (r) { state = B.normalize(r.data); render(true); })
      .catch(function () { sync('bad'); render(true); });
  }

  // ---------- Speichern ----------
  var saveTimer, saving = false, dirty = false;
  function sync(c) { $('sync').className = 'sync ' + (c || ''); }
  function change(delay) {
    render(false);
    sync('busy');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, delay == null ? 150 : delay);
  }
  function save() {
    if (saving) { dirty = true; return; }
    saving = true; dirty = false;
    B.put(state, pw).then(function () { sync(dirty ? 'busy' : ''); })
      .catch(function (e) {
        sync('bad');
        if (e.status === 401) { clearPw(); alert('Anmeldung abgelaufen – bitte neu anmelden.'); location.reload(); }
      })
      .then(function () { saving = false; if (dirty) save(); });
  }

  // ---------- Anzeige ----------
  function setVal(id, v) { var n = $(id); if (document.activeElement !== n) n.value = v || ''; }

  function render(all) {
    var s = state.scene, c = state.combat;
    $('day').textContent = s.day;
    chips('phases', B.PHASES, s.phase, function (k) { s.phase = k; });
    chips('weathers', B.WEATHER, s.weather, function (k) { s.weather = k; });
    if (all) {
      setVal('location', s.location); setVal('note', s.note);
      setVal('msg', state.message.text); setVal('ho-url', state.handout.url); setVal('ho-cap', state.handout.caption);
    }
    $('combat-on').checked = c.active;
    $('msg-on').checked = state.message.shown;
    $('ho-on').checked = state.handout.shown;
    $('round').textContent = 'Runde ' + c.round;
    renderList();
  }

  function chips(id, map, cur, set) {
    var box = $(id); box.textContent = '';
    Object.keys(map).forEach(function (k) {
      var b = el('button', k === cur ? 'on' : '', map[k].icon + ' ' + map[k].label);
      b.type = 'button';
      b.addEventListener('click', function () { set(k); change(); });
      box.appendChild(b);
    });
  }

  function renderList() {
    var c = state.combat, ul = $('list');
    ul.textContent = '';
    B.sorted(c.list).forEach(function (x) {
      var li = el('li', (x.id === c.turnId ? 'current' : '') + (x.hp === 'down' ? ' down' : ''));
      var ini = el('input', 'ini'); ini.type = 'number'; ini.inputMode = 'numeric'; ini.value = x.init;
      ini.addEventListener('change', function () { x.init = parseInt(ini.value, 10) || 0; change(); });
      li.appendChild(ini);

      var nm = el('button', 'nm', x.name); nm.type = 'button';
      nm.appendChild(el('small', '', x.kind === 'pc' ? 'SC' : 'NSC'));
      nm.addEventListener('click', function () { c.turnId = x.id; change(); });
      li.appendChild(nm);

      var hp = B.HP[x.hp] || B.HP.ok;
      var hpb = el('button', 'ico hpb ' + hp.cls, hp.short); hpb.type = 'button';
      hpb.title = 'Zustand wechseln';
      hpb.addEventListener('click', function () {
        x.hp = B.HP_ORDER[(B.HP_ORDER.indexOf(x.hp) + 1) % B.HP_ORDER.length]; change();
      });
      li.appendChild(hpb);

      var eye = el('button', 'ico', x.hidden ? '🙈' : '👁'); eye.type = 'button';
      eye.title = x.hidden ? 'Für Spieler verborgen' : 'Für Spieler sichtbar';
      eye.addEventListener('click', function () { x.hidden = !x.hidden; change(); });
      li.appendChild(eye);

      var del = el('button', 'ico', '✕'); del.type = 'button';
      del.addEventListener('click', function () {
        if (c.turnId === x.id) B.step(c, 1);
        c.list = c.list.filter(function (y) { return y.id !== x.id; });
        if (c.turnId === x.id) c.turnId = null;
        change();
      });
      li.appendChild(del);
      ul.appendChild(li);
    });
  }

  // ---------- Szene ----------
  Array.prototype.forEach.call(document.querySelectorAll('[data-day]'), function (b) {
    b.addEventListener('click', function () { state.scene.day = Math.max(1, state.scene.day + (+b.getAttribute('data-day'))); change(); });
  });
  $('location').addEventListener('input', function () { state.scene.location = this.value; change(700); });
  $('note').addEventListener('input', function () { state.scene.note = this.value; change(700); });

  // ---------- Kampf ----------
  $('combat-on').addEventListener('change', function () {
    var c = state.combat; c.active = this.checked;
    if (c.active && !c.turnId) { c.round = 1; B.step(c, 1); }
    change();
  });
  $('next').addEventListener('click', function () { B.step(state.combat, 1); change(); });
  $('prev').addEventListener('click', function () { B.step(state.combat, -1); change(); });
  $('add').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var f = this.elements, name = f.name.value.trim();
    if (!name) return;
    state.combat.list.push({ id: B.uid(), name: name, init: parseInt(f.init.value, 10) || 0, kind: f.kind.value, hp: 'ok', hidden: f.hidden.checked });
    f.name.value = ''; f.init.value = ''; f.hidden.checked = false; f.name.focus();
    change();
  });
  $('combat-end').addEventListener('click', function () {
    if (!confirm('Kampf beenden? Alle NSC werden entfernt, die SC bleiben.')) return;
    var c = state.combat;
    c.active = false; c.round = 1; c.turnId = null;
    c.list = c.list.filter(function (x) { return x.kind === 'pc'; }).map(function (x) { x.hp = 'ok'; return x; });
    change();
  });
  $('party-save').addEventListener('click', function () {
    var names = state.combat.list.filter(function (x) { return x.kind === 'pc'; }).map(function (x) { return x.name; });
    if (!names.length) { alert('Noch keine SC in der Liste.'); return; }
    try { localStorage.setItem('barovia-party', JSON.stringify(names)); } catch (e) {}
    alert('Gemerkt: ' + names.join(', '));
  });
  $('party-add').addEventListener('click', function () {
    var names = [];
    try { names = JSON.parse(localStorage.getItem('barovia-party') || '[]'); } catch (e) {}
    if (!names.length) { alert('Noch keine Gruppe gemerkt.'); return; }
    var have = state.combat.list.map(function (x) { return x.name; });
    names.forEach(function (n) { if (have.indexOf(n) === -1) state.combat.list.push({ id: B.uid(), name: n, init: 0, kind: 'pc', hp: 'ok', hidden: false }); });
    change();
  });

  // ---------- Nachricht & Handout ----------
  $('msg').addEventListener('input', function () { state.message.text = this.value; change(700); });
  $('msg-on').addEventListener('change', function () { state.message.shown = this.checked; change(); });
  $('ho-url').addEventListener('input', function () { state.handout.url = this.value.trim(); change(700); });
  $('ho-cap').addEventListener('input', function () { state.handout.caption = this.value; change(700); });
  $('ho-on').addEventListener('change', function () { state.handout.shown = this.checked; change(); });

  $('reset').addEventListener('click', function () {
    if (!confirm('Alles auf Anfang setzen?')) return;
    state = B.blank(); render(true); change();
  });

  // ---------- Start ----------
  pw = getPw();
  if (pw) check(pw).then(function (ok) { if (ok) start(); else clearPw(); }).catch(function () {});
})();
