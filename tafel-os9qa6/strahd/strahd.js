/* Barovia – Spieleranzeige. Fragt alle 2 s den Zustand beim Worker ab und zeigt ihn an.
 * ?fx=0 schaltet den Nebel ab, ?demo=1 zeigt einen Beispielzustand ohne Server.
 */
(function () {
  'use strict';
  var B = window.Barovia;
  var $ = function (id) { return document.getElementById(id); };
  var qs; try { qs = new URLSearchParams(location.search); } catch (e) { qs = { get: function () { return null; } }; }
  if (qs.get('fx') === '0') document.body.classList.add('no-fx');

  var since = null, state = B.blank(), lastMsg = '', lastHandout = '';

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  function render() {
    var s = state.scene, ph = B.PHASES[s.phase] || B.PHASES.abend, w = B.WEATHER[s.weather] || B.WEATHER.nebel;
    document.body.className = 'phase-' + s.phase + ' w-' + s.weather + (qs.get('fx') === '0' ? ' no-fx' : '');
    $('day').textContent = 'Tag ' + s.day + ' in Barovia';
    $('phase').textContent = ph.icon + ' ' + ph.label;
    $('weather').textContent = w.icon + ' ' + w.label;
    $('location').textContent = s.location || 'Barovia';
    $('note').textContent = s.note || '';

    var c = state.combat;
    $('scene').hidden = c.active;
    $('combat').hidden = !c.active;
    if (c.active) renderCombat(c);

    var m = state.message;
    $('message').hidden = !(m.shown && m.text);
    if (m.shown && m.text !== lastMsg) { $('message-text').textContent = m.text; restartFade($('message')); }
    lastMsg = m.shown ? m.text : '';

    var h = state.handout;
    var showH = !!(h.shown && h.url) && !(m.shown && m.text);
    $('handout').hidden = !showH;
    if (showH && h.url !== lastHandout) { $('handout-img').src = h.url; restartFade($('handout')); }
    $('handout-cap').textContent = h.caption || '';
    lastHandout = showH ? h.url : '';
  }

  function restartFade(node) { node.style.animation = 'none'; void node.offsetWidth; node.style.animation = ''; }

  function renderCombat(c) {
    $('round').textContent = 'Runde ' + c.round;
    var ol = $('init'); ol.textContent = '';
    var order = B.sorted(c.list);
    var nextName = '';
    order.forEach(function (x, i) {
      var shadow = x.hidden;
      if (shadow && x.id !== c.turnId) return; // Verborgene erscheinen nur, wenn sie am Zug sind
      var li = el('li', x.kind + (x.id === c.turnId ? ' current' : '') + (x.hp === 'down' ? ' down' : '') + (shadow ? ' shadow' : ''));
      li.appendChild(el('span', 'num', shadow ? '?' : String(x.init)));
      li.appendChild(el('span', 'name', shadow ? 'Etwas regt sich in den Schatten …' : x.name));
      if (x.kind !== 'pc' && !shadow && B.HP[x.hp]) li.appendChild(el('span', 'hp ' + B.HP[x.hp].cls, B.HP[x.hp].label));
      ol.appendChild(li);
    });
    // Wer ist als Nächstes dran?
    var copy = JSON.parse(JSON.stringify(c)); B.step(copy, 1);
    var nx = c.list.filter(function (x) { return x.id === copy.turnId; })[0];
    if (nx && c.turnId && !nx.hidden) nextName = nx.name;
    $('next').textContent = nextName ? 'Als Nächstes: ' + nextName : '';
  }

  function poll() {
    if (document.visibilityState === 'hidden') return schedule();
    B.get(since).then(function (r) {
      $('conn').className = 'conn ok';
      if (r.unchanged) return;
      since = r.updated_at;
      state = B.normalize(r.data);
      render();
    }).catch(function () { $('conn').className = 'conn bad'; }).then(schedule);
  }
  var timer;
  function schedule() { clearTimeout(timer); timer = setTimeout(poll, 2000); }

  function wake() { try { if (navigator.wakeLock) navigator.wakeLock.request('screen').catch(function () {}); } catch (e) {} }
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') { wake(); poll(); } });

  if (qs.get('demo') === '1') {
    state = B.normalize({
      scene: { day: 3, phase: 'nacht', weather: 'nebel', location: 'Vallaki', note: 'Die Glocken von St. Andral schweigen.' },
      combat: { active: qs.get('kampf') === '1', round: 2, turnId: 'b', list: [
        { id: 'a', name: 'Ireena', init: 17, kind: 'pc', hp: 'ok' },
        { id: 'b', name: 'Ismark', init: 15, kind: 'pc', hp: 'ok' },
        { id: 'c', name: 'Schreckenswolf', init: 14, kind: 'npc', hp: 'bloodied' },
        { id: 'd', name: 'Strahd', init: 20, kind: 'npc', hp: 'ok', hidden: true },
        { id: 'e', name: 'Zombie', init: 6, kind: 'npc', hp: 'down' }
      ] },
      message: { text: qs.get('msg') || '', shown: !!qs.get('msg') }
    });
    render();
  } else {
    render(); poll();
  }
  wake();
  setInterval(function () { location.reload(); }, 12 * 3600000);
})();
