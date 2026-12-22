/* Barovia – Tablet am Spieltisch: Szene-Modus (Musik über Spotify) und Kampf-Modus (Initiative-Tracker).
 * Der Kampfstand wird nur auf diesem Gerät gespeichert (localStorage) und übersteht ein Neuladen.
 */
(function () {
  'use strict';
  var CFG = window.BAROVIA || { spieler: [], szenen: [] };
  var SP = window.Spotify;
  var $ = function (id) { return document.getElementById(id); };
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function each(sel, fn) { Array.prototype.forEach.call(document.querySelectorAll(sel), fn); }

  // ---------- Hinweise ----------
  var toastTimer;
  function toast(msg) {
    var t = $('toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.hidden = true; }, 3500);
  }

  // ---------- Modus ----------
  var mode = 'szene';
  try { mode = localStorage.getItem('barovia-mode') || 'szene'; } catch (e) {}
  function setMode(m) {
    mode = m;
    try { localStorage.setItem('barovia-mode', m); } catch (e) {}
    $('szene').hidden = m !== 'szene';
    $('kampf').hidden = m !== 'kampf';
    each('.tabs button', function (b) { b.classList.toggle('on', b.getAttribute('data-mode') === m); });
    if (m === 'szene') pollPlayer(); else renderFight();
  }
  each('.tabs button', function (b) { b.addEventListener('click', function () { setMode(b.getAttribute('data-mode')); }); });

  // =====================================================================
  // Szene-Modus
  // =====================================================================
  var player = null, activeScene = null;
  try { activeScene = localStorage.getItem('barovia-scene'); } catch (e) {}

  function renderScenes() {
    var box = $('scenes'); box.textContent = '';
    (CFG.szenen || []).forEach(function (s) {
      var b = el('button', 'scene' + (s.name === activeScene ? ' on' : '') + (s.link ? '' : ' empty'));
      b.appendChild(el('span', 'scene-icon', s.icon || '♪'));
      b.appendChild(el('span', 'scene-name', s.name));
      if (!s.link) b.appendChild(el('span', 'scene-missing', 'keine Playlist'));
      b.addEventListener('click', function () { startScene(s); });
      box.appendChild(b);
    });
    var ok = SP.configured() && SP.connected();
    $('sp-login').hidden = ok;
    if (!SP.configured()) {
      $('sp-login-text').textContent = 'Spotify ist noch nicht eingerichtet (Client ID fehlt in szenen.js).';
      $('sp-connect').hidden = true;
    }
  }

  function startScene(s) {
    if (!SP.connected()) { toast('Zuerst mit Spotify verbinden.'); return; }
    activeScene = s.name;
    try { localStorage.setItem('barovia-scene', s.name); } catch (e) {}
    renderScenes();
    SP.play(s.link).then(function () { setTimeout(pollPlayer, 800); }).catch(handleError);
  }

  function handleError(e) {
    if (e && (e.reason === 'NO_ACTIVE_DEVICE' || e.status === 404)) { openDevices('Kein aktives Spotify gefunden.'); return; }
    if (e && e.status === 403 && /premium/i.test(e.message)) { toast('Spotify: Dafür braucht es Premium.'); return; }
    toast((e && e.message) || 'Spotify-Fehler');
  }

  function renderPlayer() {
    var p = player;
    var it = p && p.item;
    $('np-title').textContent = it ? it.name : (SP.connected() ? 'Gerade läuft nichts' : '–');
    $('np-artist').textContent = it ? (it.artists || []).map(function (a) { return a.name; }).join(', ') : '';
    $('sp-play').textContent = p && p.is_playing ? '⏸' : '⏵';
    var d = p && p.device;
    $('sp-vol').textContent = d && d.volume_percent != null ? d.volume_percent + '%' : '–';
    $('sp-device').textContent = d ? '🔊 ' + d.name : (SP.connected() ? '🔊 Gerät wählen' : '');
  }

  var pollTimer;
  function pollPlayer() {
    clearTimeout(pollTimer);
    if (!SP.connected()) { renderPlayer(); return; }
    if (mode === 'szene' && document.visibilityState === 'visible') {
      SP.state().then(function (p) {
        player = p;
        if (p && p.device && p.device.id) SP.setDevice({ id: p.device.id, name: p.device.name });
        renderPlayer();
      }).catch(function () {});
    }
    pollTimer = setTimeout(pollPlayer, 5000);
  }

  $('sp-play').addEventListener('click', function () {
    var playing = player && player.is_playing;
    (playing ? SP.pause() : SP.resume()).then(function () { if (player) player.is_playing = !playing; renderPlayer(); setTimeout(pollPlayer, 800); }).catch(handleError);
  });
  $('sp-next').addEventListener('click', function () { SP.next().then(function () { setTimeout(pollPlayer, 800); }).catch(handleError); });
  $('sp-prev').addEventListener('click', function () { SP.prev().then(function () { setTimeout(pollPlayer, 800); }).catch(handleError); });
  function changeVol(delta) {
    var cur = player && player.device && player.device.volume_percent;
    if (cur == null) { toast('Lautstärke unbekannt.'); return; }
    var v = Math.max(0, Math.min(100, cur + delta));
    SP.volume(v).then(function () { player.device.volume_percent = v; renderPlayer(); })
      .catch(function (e) { if (e.status === 403) toast('Dieses Gerät erlaubt keine Lautstärke-Steuerung.'); else handleError(e); });
  }
  $('sp-voldown').addEventListener('click', function () { changeVol(-10); });
  $('sp-volup').addEventListener('click', function () { changeVol(10); });
  $('sp-connect').addEventListener('click', function () { SP.login().catch(handleError); });
  $('sp-device').addEventListener('click', function () { if (SP.connected()) openDevices(); });

  // Geräteauswahl
  function openDevices(msg) {
    $('dev').hidden = false;
    var ul = $('dev-list'); ul.textContent = '';
    ul.appendChild(el('li', 'muted', msg ? msg + ' Suche Geräte …' : 'Suche Geräte …'));
    SP.devices().then(function (list) {
      ul.textContent = '';
      if (!list.length) { ul.appendChild(el('li', 'muted', 'Kein Gerät gefunden. Spotify auf Laptop oder Handy öffnen und kurz etwas abspielen.')); return; }
      list.forEach(function (d) {
        var li = el('li', d.is_active ? 'on' : '');
        var b = el('button', '', (d.type === 'Smartphone' ? '📱 ' : d.type === 'Computer' ? '💻 ' : '🔊 ') + d.name + (d.is_active ? ' · aktiv' : ''));
        b.addEventListener('click', function () {
          SP.transfer({ id: d.id, name: d.name }).then(function () { $('dev').hidden = true; toast('Musik läuft jetzt über ' + d.name); setTimeout(pollPlayer, 800); }).catch(handleError);
        });
        li.appendChild(b); ul.appendChild(li);
      });
    }).catch(function (e) { ul.textContent = ''; ul.appendChild(el('li', 'muted', e.message)); });
  }
  $('dev-refresh').addEventListener('click', function () { openDevices(); });
  $('dev-close').addEventListener('click', function () { $('dev').hidden = true; });

  // =====================================================================
  // Kampf-Modus
  // =====================================================================
  var FKEY = 'barovia-kampf';
  var fight = load();
  function blankFight() {
    return { started: false, round: 1, turn: null, list: (CFG.spieler || []).map(function (n) { return { id: 'pc-' + n, name: n, pc: true, init: null }; }) };
  }
  function load() {
    var f = null; try { f = JSON.parse(localStorage.getItem(FKEY)); } catch (e) {}
    if (!f || !Array.isArray(f.list)) f = blankFight();
    (CFG.spieler || []).forEach(function (n) { if (!f.list.some(function (c) { return c.id === 'pc-' + n; })) f.list.push({ id: 'pc-' + n, name: n, pc: true, init: null }); });
    return f;
  }
  function save() { try { localStorage.setItem(FKEY, JSON.stringify(fight)); } catch (e) {} }

  function order() {
    return fight.list.slice().sort(function (a, b) {
      var ai = a.init == null ? -999 : a.init, bi = b.init == null ? -999 : b.init;
      return (bi - ai) || ((a.pc ? 0 : 1) - (b.pc ? 0 : 1)) || a.name.localeCompare(b.name);
    });
  }
  function alive(c) { return c.pc || c.hp == null || c.hp > 0; }

  function step(dir) {
    var o = order().filter(function (c) { return c.init != null && alive(c); });
    if (!o.length) return;
    var i = -1; o.forEach(function (c, k) { if (c.id === fight.turn) i = k; });
    var n = i + dir;
    if (i === -1) n = dir > 0 ? 0 : o.length - 1;
    else if (n >= o.length) { n = 0; fight.round++; }
    else if (n < 0) { n = o.length - 1; fight.round = Math.max(1, fight.round - 1); }
    fight.turn = o[n].id;
  }

  function renderFight() {
    var ul = $('k-list'); ul.textContent = '';
    var missing = fight.list.filter(function (c) { return c.pc && c.init == null; }).length;
    $('k-round').textContent = fight.started ? 'Runde ' + fight.round : 'Initiative eintragen';
    $('k-hint').textContent = fight.started ? '' : (missing ? 'Tippe auf deinen Namen und gib deine Initiative ein' : 'Alle bereit – Start drücken');
    $('k-next').textContent = fight.started ? 'Weiter ▶' : 'Start ▶';
    $('k-prev').hidden = !fight.started;

    order().forEach(function (c) {
      var li = el('li', (c.pc ? 'pc' : 'npc') + (c.id === fight.turn ? ' current' : '') + (alive(c) ? '' : ' down') + (c.init == null ? ' missing' : ''));
      var ini = el('button', 'k-ini', c.init == null ? '–' : String(c.init));
      ini.addEventListener('click', function () { editInit(c); });
      li.appendChild(ini);
      var nm = el('button', 'k-name', c.name);
      nm.addEventListener('click', function () { if (c.init == null || !fight.started) editInit(c); else { fight.turn = c.id; save(); renderFight(); } });
      li.appendChild(nm);
      if (!c.pc) {
        if (c.hp != null) {
          var hp = el('button', 'k-hp', c.hp + (c.maxHp ? ' / ' + c.maxHp : '') + ' TP');
          hp.addEventListener('click', function () { editHp(c); });
          li.appendChild(hp);
        }
        var del = el('button', 'k-del', '✕');
        del.addEventListener('click', function () {
          if (fight.turn === c.id) step(1);
          fight.list = fight.list.filter(function (x) { return x.id !== c.id; });
          if (fight.turn === c.id) fight.turn = null;
          save(); renderFight();
        });
        li.appendChild(del);
      }
      ul.appendChild(li);
    });
    var cur = ul.querySelector('.current');
    if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest' });
  }

  $('k-next').addEventListener('click', function () {
    if (!fight.started) {
      var missing = fight.list.filter(function (c) { return c.init == null; });
      if (missing.length && !confirm('Ohne Initiative: ' + missing.map(function (c) { return c.name; }).join(', ') + '. Trotzdem starten?')) return;
      fight.started = true; fight.round = 1; fight.turn = null;
    }
    step(1); save(); renderFight();
  });
  $('k-prev').addEventListener('click', function () { step(-1); save(); renderFight(); });
  $('k-end').addEventListener('click', function () {
    if (!confirm('Kampf beenden? Monster werden entfernt, die Initiative der Spieler gelöscht.')) return;
    fight = blankFight(); save(); renderFight();
  });

  function d20() { var a = new Uint32Array(1); crypto.getRandomValues(a); return 1 + (a[0] % 20); }
  $('k-roll').addEventListener('click', function () {
    var n = 0;
    fight.list.forEach(function (c) { if (!c.pc) { c.init = d20() + (c.bonus || 0); n++; } });
    if (!n) { toast('Noch keine Monster in der Liste.'); return; }
    save(); renderFight(); toast(n + ' Monster neu gewürfelt.');
  });

  // Monster hinzufügen
  $('k-add').addEventListener('click', function () {
    $('add').hidden = false; var f = $('add-form'); f.reset(); f.elements.count.value = 1; f.elements.bonus.value = 0;
    setTimeout(function () { f.elements.name.focus(); }, 50);
  });
  $('add-cancel').addEventListener('click', function () { $('add').hidden = true; });
  $('add-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var f = this.elements, name = f.name.value.trim();
    if (!name) return;
    var count = Math.max(1, Math.min(12, parseInt(f.count.value, 10) || 1));
    var bonus = parseInt(f.bonus.value, 10) || 0;
    var hp = f.hp.value === '' ? null : Math.max(0, parseInt(f.hp.value, 10) || 0);
    for (var i = 1; i <= count; i++) {
      fight.list.push({
        id: 'm-' + Date.now().toString(36) + i, name: count > 1 ? name + ' ' + i : name, pc: false,
        bonus: bonus, init: d20() + bonus, hp: hp, maxHp: hp
      });
    }
    $('add').hidden = true; save(); renderFight();
  });

  // ---------- Zifferntastatur ----------
  var pad = null;
  function openPad(title, actions, allowNeg) {
    pad = { value: '', negative: false };
    $('pad-title').textContent = title;
    $('pad-minus').style.visibility = allowNeg ? 'visible' : 'hidden';
    var box = $('pad-actions'); box.textContent = '';
    actions.forEach(function (a) {
      var b = el('button', a.cls || '', a.label);
      b.addEventListener('click', function () {
        if (pad.value === '' && !a.allowEmpty) return;
        var v = pad.value === '' ? null : (pad.negative ? -1 : 1) * parseInt(pad.value, 10);
        closePad(); a.fn(v);
      });
      box.appendChild(b);
    });
    var cancel = el('button', '', 'Abbrechen');
    cancel.addEventListener('click', closePad);
    box.appendChild(cancel);
    renderPad(); $('pad').hidden = false;
  }
  function renderPad() { $('pad-value').textContent = pad.value === '' ? '\u00a0' : (pad.negative ? '−' : '') + pad.value; }
  function closePad() { $('pad').hidden = true; pad = null; }
  each('.pad-keys button', function (b) {
    b.addEventListener('click', function () {
      if (!pad) return;
      var k = b.getAttribute('data-k');
      if (k === 'back') pad.value = pad.value.slice(0, -1);
      else if (k === '-') pad.negative = !pad.negative;
      else if (pad.value.length < 3) pad.value = (pad.value === '0' ? '' : pad.value) + k;
      renderPad();
    });
  });
  $('pad').addEventListener('click', function (ev) { if (ev.target === $('pad')) closePad(); });

  function editInit(c) {
    openPad('Initiative für ' + c.name, [
      { label: 'Übernehmen', cls: 'primary', fn: function (v) { c.init = v; save(); renderFight(); } },
      { label: 'Löschen', allowEmpty: true, fn: function () { c.init = null; save(); renderFight(); } }
    ], true);
  }
  function editHp(c) {
    openPad(c.name + ': ' + c.hp + ' TP', [
      { label: 'Schaden', cls: 'danger', fn: function (v) { c.hp = Math.max(0, c.hp - Math.abs(v)); save(); renderFight(); } },
      { label: 'Heilung', fn: function (v) { c.hp = c.hp + Math.abs(v); if (c.maxHp) c.hp = Math.min(c.maxHp, c.hp); save(); renderFight(); } },
      { label: 'Setzen', fn: function (v) { c.hp = Math.max(0, v); save(); renderFight(); } }
    ], false);
  }

  // ---------- Start ----------
  function wake() { try { if (navigator.wakeLock) navigator.wakeLock.request('screen').catch(function () {}); } catch (e) {} }
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') { wake(); if (mode === 'szene') pollPlayer(); } });

  renderScenes();
  SP.handleRedirect().then(function (ok) {
    if (ok) { toast('Mit Spotify verbunden.'); renderScenes(); }
  }).catch(function (e) { toast(e.message); }).then(function () { setMode(mode); });
  wake();
})();
