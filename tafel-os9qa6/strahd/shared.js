/* Barovia – gemeinsame Teile von Spieleranzeige (Tablet) und Fernsteuerung (Spielleitung) */
window.Barovia = (function () {
  'use strict';

  var ROOM = 'strahd';
  var API = window.GB_API;

  var PHASES = {
    morgen: { icon: '🌫️', label: 'Morgengrauen', tint: '#2a2a33' },
    tag:    { icon: '☁️', label: 'Grauer Tag', tint: '#2b2f33' },
    abend:  { icon: '🕯️', label: 'Abenddämmerung', tint: '#33201c' },
    nacht:  { icon: '🌑', label: 'Nacht', tint: '#0e0d16' }
  };
  var WEATHER = {
    nebel:   { icon: '🌫️', label: 'Dichter Nebel' },
    bedeckt: { icon: '☁️', label: 'Bleierner Himmel' },
    regen:   { icon: '🌧️', label: 'Kalter Regen' },
    sturm:   { icon: '⛈️', label: 'Gewittersturm' },
    schnee:  { icon: '🌨️', label: 'Schneetreiben' },
    klar:    { icon: '🌕', label: 'Ungewöhnlich klar' }
  };
  var HP = {
    ok:       { label: 'unverletzt', short: 'ok', cls: 'hp-ok' },
    hurt:     { label: 'angeschlagen', short: 'angeschl.', cls: 'hp-hurt' },
    bloodied: { label: 'blutend', short: 'blutend', cls: 'hp-bloodied' },
    dying:    { label: 'dem Tod nahe', short: 'kritisch', cls: 'hp-dying' },
    down:     { label: 'gefallen', short: 'gefallen', cls: 'hp-down' }
  };
  var HP_ORDER = ['ok', 'hurt', 'bloodied', 'dying', 'down'];

  function blank() {
    return {
      v: 1,
      scene: { day: 1, phase: 'abend', weather: 'nebel', location: 'Das Dorf Barovia', note: '' },
      combat: { active: false, round: 1, turnId: null, list: [] },
      message: { text: '', shown: false },
      handout: { url: '', caption: '', shown: false }
    };
  }

  // Fehlende Felder ergänzen, damit ältere Stände weiter funktionieren
  function normalize(s) {
    var b = blank();
    if (!s || typeof s !== 'object') return b;
    ['scene', 'combat', 'message', 'handout'].forEach(function (k) {
      var src = s[k] && typeof s[k] === 'object' ? s[k] : {};
      Object.keys(b[k]).forEach(function (f) { if (src[f] !== undefined) b[k][f] = src[f]; });
    });
    if (!Array.isArray(b.combat.list)) b.combat.list = [];
    return b;
  }

  function sorted(list) {
    return list.slice().sort(function (a, b) {
      return (b.init - a.init) || ((a.kind === 'pc' ? 0 : 1) - (b.kind === 'pc' ? 0 : 1)) || String(a.name).localeCompare(String(b.name));
    });
  }

  // Nächster bzw. vorheriger Zug; gefallene NSC werden übersprungen
  function step(combat, dir) {
    var order = sorted(combat.list).filter(function (c) { return !(c.kind !== 'pc' && c.hp === 'down'); });
    if (!order.length) { combat.turnId = null; return; }
    var i = -1;
    for (var k = 0; k < order.length; k++) if (order[k].id === combat.turnId) i = k;
    if (i === -1) { combat.turnId = order[dir > 0 ? 0 : order.length - 1].id; return; }
    var n = i + dir;
    if (n >= order.length) { n = 0; combat.round++; }
    if (n < 0) { n = order.length - 1; combat.round = Math.max(1, combat.round - 1); }
    combat.turnId = order[n].id;
  }

  function get(since) {
    var url = API + '/tablet/state/' + ROOM + (since ? '?since=' + encodeURIComponent(since) : '');
    return fetch(url, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }

  function put(state, password) {
    return fetch(API + '/admin/tablet/state/' + ROOM, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + password },
      body: JSON.stringify({ data: state })
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) { var e = new Error(j.error || ('HTTP ' + r.status)); e.status = r.status; throw e; }
        return j;
      });
    });
  }

  function uid() { return Math.random().toString(36).slice(2, 9); }

  return { PHASES: PHASES, WEATHER: WEATHER, HP: HP, HP_ORDER: HP_ORDER, blank: blank, normalize: normalize, sorted: sorted, step: step, get: get, put: put, uid: uid };
})();
