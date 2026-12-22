/* Barovia – Spotify-Steuerung (Web API, Anmeldung per PKCE direkt im Browser, ohne Server).
 * Steuert das Gerät, auf dem Spotify gerade läuft (Laptop/Handy an der Soundbar). Braucht Spotify Premium.
 * Die Anmeldung bleibt nur auf diesem Gerät gespeichert (localStorage).
 */
window.Spotify = (function () {
  'use strict';
  var CFG = window.BAROVIA || {};
  var KEY = 'barovia-spotify';
  var SCOPES = 'user-read-playback-state user-modify-playback-state';
  var REDIRECT = location.origin + location.pathname;
  var tok = load();

  function load() { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch (e) { return null; } }
  function store(t) { tok = t; try { localStorage.setItem(KEY, JSON.stringify(t)); } catch (e) {} }

  function b64url(buf) {
    var s = '', b = new Uint8Array(buf);
    for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function randomString(n) {
    var a = new Uint8Array(n); crypto.getRandomValues(a);
    var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    var s = ''; for (var i = 0; i < n; i++) s += chars[a[i] % chars.length];
    return s;
  }

  function configured() { return !!CFG.clientId; }
  function connected() { return !!(tok && tok.refresh); }

  function login() {
    var verifier = randomString(64), state = randomString(16);
    try { localStorage.setItem(KEY + '-pkce', JSON.stringify({ v: verifier, s: state })); } catch (e) {}
    return crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)).then(function (h) {
      var q = new URLSearchParams({
        response_type: 'code', client_id: CFG.clientId, scope: SCOPES, redirect_uri: REDIRECT,
        code_challenge_method: 'S256', code_challenge: b64url(h), state: state
      });
      location.href = 'https://accounts.spotify.com/authorize?' + q.toString();
    });
  }

  function tokenRequest(params) {
    params.client_id = CFG.clientId;
    return fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString()
    }).then(function (r) {
      return r.json().then(function (j) {
        if (!r.ok) throw new Error(j.error_description || j.error || ('HTTP ' + r.status));
        store({ access: j.access_token, refresh: j.refresh_token || (tok && tok.refresh), exp: Date.now() + (j.expires_in - 60) * 1000 });
      });
    });
  }

  // Nach der Rückkehr von Spotify den Code gegen Tokens tauschen
  function handleRedirect() {
    var q = new URLSearchParams(location.search);
    if (!q.get('code') && !q.get('error')) return Promise.resolve(false);
    var pk = {}; try { pk = JSON.parse(localStorage.getItem(KEY + '-pkce')) || {}; } catch (e) {}
    history.replaceState(null, '', REDIRECT);
    if (q.get('error')) return Promise.reject(new Error('Spotify: ' + q.get('error')));
    if (!pk.v || q.get('state') !== pk.s) return Promise.reject(new Error('Anmeldung abgelaufen, bitte nochmals verbinden.'));
    localStorage.removeItem(KEY + '-pkce');
    return tokenRequest({ grant_type: 'authorization_code', code: q.get('code'), redirect_uri: REDIRECT, code_verifier: pk.v }).then(function () { return true; });
  }

  function access() {
    if (!connected()) return Promise.reject(new Error('Nicht verbunden'));
    if (tok.access && Date.now() < tok.exp) return Promise.resolve(tok.access);
    return tokenRequest({ grant_type: 'refresh_token', refresh_token: tok.refresh }).then(function () { return tok.access; })
      .catch(function (e) { if (/invalid_grant|revoked/i.test(e.message)) store(null); throw e; });
  }

  // Aufruf der Web API; Fehler bekommen .status und .reason (z. B. NO_ACTIVE_DEVICE)
  function api(method, path, body) {
    return access().then(function (t) {
      return fetch('https://api.spotify.com/v1' + path, {
        method: method,
        headers: Object.assign({ 'Authorization': 'Bearer ' + t }, body ? { 'Content-Type': 'application/json' } : {}),
        body: body ? JSON.stringify(body) : undefined
      });
    }).then(function (r) {
      if (r.status === 204 || r.status === 202) return null;
      return r.text().then(function (txt) {
        var j = null; try { j = txt ? JSON.parse(txt) : null; } catch (e) {}
        if (!r.ok) {
          var err = new Error((j && j.error && j.error.message) || ('HTTP ' + r.status));
          err.status = r.status; err.reason = j && j.error && j.error.reason;
          throw err;
        }
        return j;
      });
    });
  }

  // Spotify-Link → URI (Playlist, Album oder Künstler)
  function toUri(link) {
    if (!link) return '';
    if (/^spotify:/.test(link)) return link;
    var m = String(link).match(/open\.spotify\.com\/(?:intl-[a-z]+\/)?(playlist|album|artist)\/([A-Za-z0-9]+)/);
    return m ? 'spotify:' + m[1] + ':' + m[2] : '';
  }

  var device = null; // gewähltes Gerät {id, name}
  try { device = JSON.parse(localStorage.getItem(KEY + '-device')); } catch (e) {}
  function setDevice(d) { device = d; try { localStorage.setItem(KEY + '-device', JSON.stringify(d)); } catch (e) {} }

  function devQuery() { return device && device.id ? '?device_id=' + encodeURIComponent(device.id) : ''; }

  function play(link) {
    var uri = toUri(link);
    if (!uri) return Promise.reject(new Error('Für diese Szene ist noch keine Playlist hinterlegt.'));
    return api('PUT', '/me/player/play' + devQuery(), { context_uri: uri })
      .then(function () { return api('PUT', '/me/player/shuffle?state=true' + (device && device.id ? '&device_id=' + encodeURIComponent(device.id) : '')).catch(function () {}); })
      .then(function () { return api('POST', '/me/player/next' + devQuery()).catch(function () {}); });
  }

  return {
    configured: configured,
    connected: connected,
    login: login,
    logout: function () { store(null); },
    handleRedirect: handleRedirect,
    state: function () { return api('GET', '/me/player'); },
    devices: function () { return api('GET', '/me/player/devices').then(function (j) { return (j && j.devices) || []; }); },
    transfer: function (d) { setDevice(d); return api('PUT', '/me/player', { device_ids: [d.id], play: false }); },
    device: function () { return device; },
    setDevice: setDevice,
    play: play,
    resume: function () { return api('PUT', '/me/player/play' + devQuery()); },
    pause: function () { return api('PUT', '/me/player/pause' + devQuery()); },
    next: function () { return api('POST', '/me/player/next' + devQuery()); },
    prev: function () { return api('POST', '/me/player/previous' + devQuery()); },
    volume: function (v) { return api('PUT', '/me/player/volume?volume_percent=' + Math.max(0, Math.min(100, v)) + (device && device.id ? '&device_id=' + encodeURIComponent(device.id) : '')); },
    toUri: toUri
  };
})();
