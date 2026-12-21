/* Status-Display: Uhr, Wetter (Open-Meteo), ÖV (transport.opendata.ch), Fokus-Timer, Call-Anzeige.
 * Läuft ohne Server: alle Daten holt das Tablet direkt bei den öffentlichen APIs.
 * Einstellungen liegen nur im Browser des Tablets (localStorage).
 */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var DEFAULTS = { stations: 'Arnegg', place: 'Arnegg', lat: '47.4436', lon: '9.2508', nightFrom: '23:00', nightTo: '06:30' };
  var KEY = 'tafel-status';
  var cfg = load(KEY, {});
  Object.keys(DEFAULTS).forEach(function (k) { if (!cfg[k]) cfg[k] = DEFAULTS[k]; });
  // URL-Parameter überschreiben die Einstellungen (z. B. ?stations=Arnegg,Gossau)
  try {
    var qs = new URLSearchParams(location.search);
    Object.keys(DEFAULTS).forEach(function (k) { if (qs.get(k)) cfg[k] = qs.get(k); });
  } catch (e) {}

  function load(k, fb) { try { var v = JSON.parse(localStorage.getItem(k)); return v || fb; } catch (e) { return fb; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function hm(d) { return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  var DAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
  var MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

  // ---------- Uhr & Nachtmodus ----------
  var nightOverride = 0;
  function minutesOf(s) { var p = String(s).split(':'); return (+p[0]) * 60 + (+p[1] || 0); }
  function isNight(d) {
    var m = d.getHours() * 60 + d.getMinutes(), a = minutesOf(cfg.nightFrom), b = minutesOf(cfg.nightTo);
    return a > b ? (m >= a || m < b) : (m >= a && m < b);
  }
  var wasNight = null;
  function tick() {
    var d = new Date();
    $('time').textContent = hm(d);
    $('date').textContent = DAYS[d.getDay()] + ', ' + d.getDate() + '. ' + MONTHS[d.getMonth()];
    var night = isNight(d) && Date.now() > nightOverride && !callOn();
    $('night').hidden = !night;
    if (night) $('night-time').textContent = hm(d);
    if (night !== wasNight) { brightness(night ? 5 : 160); wasNight = night; }
    renderFocus();
    renderCall();
    if (d.getSeconds() % 15 === 0) renderOv();
  }
  $('night').addEventListener('click', function () { nightOverride = Date.now() + 60 * 1000; tick(); });

  // Fully Kiosk Browser kann die echte Bildschirmhelligkeit setzen
  function brightness(v) { try { if (window.fully && fully.setScreenBrightness) fully.setScreenBrightness(v); } catch (e) {} }

  // ---------- Wetter ----------
  var WMO = {
    0: ['☀️', 'Klar'], 1: ['🌤️', 'Überwiegend klar'], 2: ['⛅', 'Teilweise bewölkt'], 3: ['☁️', 'Bedeckt'],
    45: ['🌫️', 'Nebel'], 48: ['🌫️', 'Reifnebel'],
    51: ['🌦️', 'Leichter Niesel'], 53: ['🌦️', 'Niesel'], 55: ['🌧️', 'Starker Niesel'], 56: ['🌧️', 'Gefrierender Niesel'], 57: ['🌧️', 'Gefrierender Niesel'],
    61: ['🌦️', 'Leichter Regen'], 63: ['🌧️', 'Regen'], 65: ['🌧️', 'Starker Regen'], 66: ['🌧️', 'Gefrierender Regen'], 67: ['🌧️', 'Gefrierender Regen'],
    71: ['🌨️', 'Leichter Schneefall'], 73: ['🌨️', 'Schneefall'], 75: ['❄️', 'Starker Schneefall'], 77: ['🌨️', 'Schneegriesel'],
    80: ['🌦️', 'Regenschauer'], 81: ['🌧️', 'Regenschauer'], 82: ['⛈️', 'Heftige Schauer'], 85: ['🌨️', 'Schneeschauer'], 86: ['❄️', 'Schneeschauer'],
    95: ['⛈️', 'Gewitter'], 96: ['⛈️', 'Gewitter mit Hagel'], 99: ['⛈️', 'Gewitter mit Hagel']
  };
  function wmo(code, isDay) {
    var w = WMO[code] || ['·', '–'];
    if (!isDay && (code === 0 || code === 1)) return ['🌙', w[1]];
    return w;
  }

  function loadWeather() {
    var url = 'https://api.open-meteo.com/v1/forecast?latitude=' + encodeURIComponent(cfg.lat) + '&longitude=' + encodeURIComponent(cfg.lon) +
      '&current=temperature_2m,apparent_temperature,weather_code,is_day,wind_speed_10m' +
      '&minutely_15=precipitation&forecast_minutely_15=8' +
      '&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,precipitation_probability_max,precipitation_sum' +
      '&timezone=Europe%2FZurich&forecast_days=4';
    return fetch(url).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }).then(renderWeather)
      .catch(function () { $('w-desc').textContent = 'Wetter nicht erreichbar'; });
  }

  function renderWeather(w) {
    var c = w.current || {};
    var icon = wmo(c.weather_code, c.is_day);
    $('w-icon').textContent = icon[0];
    $('w-temp').textContent = Math.round(c.temperature_2m) + '°';
    $('w-desc').textContent = icon[1] + ' in ' + cfg.place + ' · gefühlt ' + Math.round(c.apparent_temperature) + '° · Wind ' + Math.round(c.wind_speed_10m) + ' km/h';

    var rain = (w.minutely_15 && w.minutely_15.precipitation) || [];
    var bars = $('rain-bars'); bars.textContent = '';
    var max = Math.max(1, Math.max.apply(null, rain.concat([0]))), sum = 0;
    rain.forEach(function (mm) {
      sum += mm || 0;
      var i = el('i', mm > 0 ? '' : 'zero');
      i.style.height = (mm > 0 ? Math.max(8, Math.round(mm / max * 100)) : 2) + '%';
      bars.appendChild(i);
    });
    $('rain-sum').textContent = sum > 0 ? (Math.round(sum * 10) / 10) + ' mm' : 'trocken';

    var dl = w.daily || {};
    if (dl.sunrise) {
      $('sunrise').textContent = '🌅 ' + String(dl.sunrise[0]).slice(11, 16);
      $('sunset').textContent = '🌇 ' + String(dl.sunset[0]).slice(11, 16);
    }
    var box = $('days'); box.textContent = '';
    (dl.time || []).forEach(function (t, i) {
      var d = new Date(t + 'T12:00:00');
      var day = el('div', 'day' + (i === 0 ? ' today' : ''));
      day.appendChild(el('div', 'day-name', i === 0 ? 'Heute' : DAYS[d.getDay()].slice(0, 2)));
      day.appendChild(el('div', 'day-icon', wmo(dl.weather_code[i], true)[0]));
      var temp = el('div', 'day-temp', Math.round(dl.temperature_2m_max[i]) + '° ');
      temp.appendChild(el('span', 'lo', Math.round(dl.temperature_2m_min[i]) + '°'));
      day.appendChild(temp);
      var p = dl.precipitation_probability_max ? dl.precipitation_probability_max[i] : null;
      day.appendChild(el('div', 'day-rain', p != null ? '💧 ' + p + '%' : ''));
      box.appendChild(day);
    });
  }

  // ---------- ÖV ----------
  // Zuerst über den eigenen Worker (OJP 2.0, offizielle Echtzeit), sonst direkt bei transport.opendata.ch
  var departures = [], ovLoaded = 0, ovSource = '';
  var ids = load('tafel-ids', {});
  function stations() { return String(cfg.stations).split(',').map(function (s) { return s.trim(); }).filter(Boolean); }

  function stationId(name) {
    if (/^\d{7}$/.test(name)) return Promise.resolve(name);
    if (ids[name]) return Promise.resolve(ids[name]);
    return fetch('https://transport.opendata.ch/v1/locations?type=station&query=' + encodeURIComponent(name))
      .then(function (r) { return r.json(); })
      .then(function (j) {
        var st = (j.stations || []).filter(function (s) { return s.id; })[0];
        if (!st) return null;
        ids[name] = String(st.id); save('tafel-ids', ids);
        return ids[name];
      }).catch(function () { return null; });
  }

  function fromOjp(st) {
    if (!window.GB_API) return Promise.reject(new Error('kein Worker'));
    return stationId(st).then(function (id) {
      if (!id) throw new Error('Haltestelle unbekannt');
      return fetch(window.GB_API + '/tablet/ov?limit=12&id=' + id);
    }).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (j) {
        return (j.departures || []).map(function (d) {
          var delay = d.estimated ? Math.round((d.estimated - d.planned) / 60000) : 0;
          return {
            station: st, planned: d.planned, real: d.planned + Math.max(0, delay) * 60000, delay: delay,
            line: d.line, to: d.to, platform: d.platform, platformChanged: d.platformChanged, cancelled: d.cancelled, src: 'ojp'
          };
        });
      });
  }

  function fromOpendata(st) {
    return fetch('https://transport.opendata.ch/v1/stationboard?limit=12&station=' + encodeURIComponent(st))
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (j) {
        return (j.stationboard || []).map(function (b) {
          var s = b.stop || {};
          var planned = (s.departureTimestamp || 0) * 1000;
          var prog = s.prognosis && s.prognosis.departure ? Date.parse(String(s.prognosis.departure).replace(/([+-]\d\d)(\d\d)$/, '$1:$2')) : NaN;
          var delay = typeof s.delay === 'number' ? s.delay : (prog ? Math.round((prog - planned) / 60000) : 0);
          return {
            station: st, planned: planned, real: planned + Math.max(0, delay || 0) * 60000, delay: delay || 0,
            line: (b.category || '') + (b.number && b.number !== b.category ? b.number : ''),
            to: b.to || '', platform: (s.prognosis && s.prognosis.platform) || s.platform || '',
            platformChanged: false, cancelled: !!(s.prognosis && s.prognosis.cancelled) || !!b.cancelled, src: 'opendata'
          };
        });
      });
  }

  function loadOv() {
    var list = stations();
    $('ov-station').textContent = list.join(' · ') || 'ÖV';
    return Promise.all(list.map(function (st) {
      return fromOjp(st).catch(function () { return fromOpendata(st); }).catch(function () { return null; });
    })).then(function (all) {
      if (all.every(function (a) { return a === null; })) {
        if (!departures.length) $('ov-list').innerHTML = '<li class="muted">Fahrplan nicht erreichbar</li>';
        return;
      }
      departures = [].concat.apply([], all.filter(Boolean)).sort(function (a, b) { return a.real - b.real; });
      ovSource = departures.some(function (d) { return d.src === 'ojp'; }) ? 'Echtzeit' : 'opendata';
      ovLoaded = Date.now();
      renderOv();
    });
  }

  function renderOv() {
    var now = Date.now();
    var ul = $('ov-list');
    var upcoming = departures.filter(function (d) { return d.real > now - 30000; }).slice(0, 6);
    if (!departures.length) return;
    ul.textContent = '';
    if (!upcoming.length) { ul.appendChild(el('li', 'muted', 'Keine Abfahrten mehr')); return; }
    var multi = stations().length > 1;
    upcoming.forEach(function (d) {
      var li = el('li', d.cancelled ? 'cancel' : '');
      var when = el('span', 'ov-when', hm(new Date(d.planned)));
      if (d.delay > 0) when.appendChild(el('span', 'delay', '+' + d.delay));
      li.appendChild(when);
      li.appendChild(el('span', 'ov-line', d.line || '–'));
      var to = el('span', 'ov-to', d.to + (multi ? ' (ab ' + d.station + ')' : ''));
      if (d.platform) to.appendChild(el('span', d.platformChanged ? 'gl changed' : 'gl', ' · Gl. ' + d.platform + (d.platformChanged ? '!' : '')));
      li.appendChild(to);
      var mins = Math.round((d.real - now) / 60000);
      li.appendChild(el('span', 'ov-in' + (mins <= 5 ? ' soon' : ''), d.cancelled ? 'fällt aus' : (mins <= 0 ? 'jetzt' : 'in ' + mins + "'")));
      ul.appendChild(li);
    });
    var age = Math.round((now - ovLoaded) / 60000);
    $('ov-age').textContent = age >= 3 ? 'Stand vor ' + age + ' min' : ovSource;
  }

  // ---------- Fokus-Timer ----------
  var focus = load('tafel-focus', null); // {start, end}
  function startFocus(min) {
    focus = { start: Date.now(), end: Date.now() + min * 60000, beeped: false };
    save('tafel-focus', focus); unlockAudio(); renderFocus();
  }
  function stopFocus() { focus = null; save('tafel-focus', null); renderFocus(); }
  function renderFocus() {
    var box = $('focus');
    box.parentNode.classList.toggle('with-focus', !!focus);
    if (!focus) { box.hidden = true; $('focus-stop').hidden = true; return; }
    var now = Date.now(), left = focus.end - now;
    if (left < -5 * 60000) { stopFocus(); return; }
    box.hidden = false; $('focus-stop').hidden = false;
    box.className = 'focus' + (left <= 0 ? ' done' : '');
    if (left <= 0) {
      $('focus-left').textContent = 'Pause!';
      $('focus-bar').style.width = '100%';
      if (!focus.beeped) { focus.beeped = true; save('tafel-focus', focus); beep(); }
      return;
    }
    var s = Math.ceil(left / 1000);
    $('focus-left').textContent = pad(Math.floor(s / 60)) + ':' + pad(s % 60);
    $('focus-bar').style.width = Math.min(100, (now - focus.start) / (focus.end - focus.start) * 100).toFixed(1) + '%';
  }
  Array.prototype.forEach.call(document.querySelectorAll('[data-focus]'), function (b) {
    b.addEventListener('click', function () { startFocus(+b.getAttribute('data-focus')); });
  });
  $('focus-stop').addEventListener('click', stopFocus);

  var actx = null;
  function unlockAudio() { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === 'suspended') actx.resume(); } catch (e) {} }
  function beep() {
    if (!actx) return;
    try {
      [0, 0.35, 0.7].forEach(function (t) {
        var o = actx.createOscillator(), g = actx.createGain();
        o.frequency.value = 880; o.connect(g); g.connect(actx.destination);
        g.gain.setValueAtTime(0.0001, actx.currentTime + t);
        g.gain.exponentialRampToValueAtTime(0.3, actx.currentTime + t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + t + 0.25);
        o.start(actx.currentTime + t); o.stop(actx.currentTime + t + 0.3);
      });
    } catch (e) {}
  }

  // ---------- Call-Anzeige ----------
  var call = load('tafel-call', null); // {since}
  function callOn() { return !!call; }
  function renderCall() {
    $('call-overlay').hidden = !call;
    if (call) {
      var m = Math.floor((Date.now() - call.since) / 60000);
      $('call-since').textContent = 'seit ' + hm(new Date(call.since)) + (m > 0 ? ' · ' + m + ' min' : '');
    }
  }
  $('call-btn').addEventListener('click', function () { call = { since: Date.now() }; save('tafel-call', call); renderCall(); });
  $('call-overlay').addEventListener('click', function () { call = null; save('tafel-call', null); renderCall(); });

  // ---------- Einstellungen ----------
  var dlg = $('settings'), form = $('settings-form');
  $('settings-btn').addEventListener('click', function () {
    Object.keys(DEFAULTS).forEach(function (k) { form.elements[k].value = cfg[k]; });
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
  });
  dlg.addEventListener('close', function () {
    if (dlg.returnValue !== 'save') return;
    Object.keys(DEFAULTS).forEach(function (k) { cfg[k] = form.elements[k].value.trim() || DEFAULTS[k]; });
    save(KEY, cfg);
    departures = []; loadOv(); loadWeather(); tick();
  });

  // ---------- Bildschirm anlassen ----------
  function wake() { try { if (navigator.wakeLock && document.visibilityState === 'visible') navigator.wakeLock.request('screen').catch(function () {}); } catch (e) {} }
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') { wake(); loadOv(); loadWeather(); }
  });

  // ---------- Start ----------
  tick();
  setInterval(tick, 1000);
  loadWeather(); setInterval(loadWeather, 10 * 60000);
  loadOv(); setInterval(loadOv, 60000);
  wake();
  // Alle 6 Stunden neu laden, damit Änderungen an der Seite ankommen
  setInterval(function () { if (!focus && !call) location.reload(); }, 6 * 3600000);
})();
