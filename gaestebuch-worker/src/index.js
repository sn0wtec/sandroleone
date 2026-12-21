/* sandroleone.ch – Gästebuch-API (Cloudflare Worker + D1)
 *
 * Öffentlich:
 *   GET  /entries?page=1        freigegebene Einträge (neueste zuerst)
 *   POST /entries               neuen Eintrag anlegen
 * Admin (Header "Authorization: Bearer <ADMIN_PASSWORD>"):
 *   GET    /admin/entries               alle Einträge inkl. wartende
 *   POST   /admin/entries/:id/approve   freigeben
 *   DELETE /admin/entries/:id           löschen
 *
 * Gedanken (Blog):
 *   GET    /thoughts?page=1             öffentlich, neueste zuerst
 *   POST   /admin/thoughts              neuer Gedanke {text}
 *   PUT    /admin/thoughts/:id          bearbeiten {text}
 *   DELETE /admin/thoughts/:id          löschen
 *
 * Herzen:
 *   POST /hearts {kind: 'entry'|'thought', id}   ein Herz pro IP, Eintrag und Tag
 *
 * Besucherzähler:
 *   GET  /counter        aktueller Stand
 *   POST /counter/hit    +1 (der Browser zählt sich nur einmal pro Sitzung)
 *
 * Tablet-Anzeigen (Strahd-Begleiter):
 *   GET  /tablet/state/:room?since=…   Zustand lesen ({unchanged:true}, wenn seit «since» nichts geändert hat)
 *   PUT  /admin/tablet/state/:room     Zustand speichern {data: {...}}
 *   GET  /tablet/ov?id=8506302         Abfahrten mit Echtzeit über OJP 2.0 (opentransportdata.swiss),
 *                                      braucht das Secret OJP_API_KEY; Antwort wird 30 s zwischengespeichert
 *   GET  /tablet/auto                  Fahrzeit mit Verkehr (TomTom) für die festen Strecken unten,
 *                                      braucht das Secret TOMTOM_API_KEY; Antwort wird 5 min zwischengespeichert
 */

const PAGE_SIZE = 20;
const LIMITS = { name: 40, message: 1000, homepage: 200 };
const RATE_WINDOW_MIN = 10;   // Minuten
const RATE_MAX = 3;           // Einträge pro IP und Zeitfenster
const MIN_FILL_MS = 3000;     // Bots füllen schneller aus als Menschen
const THOUGHT_MAX = 3000;
const THOUGHTS_PAGE = 15;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cors = corsHeaders(request, env);

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    try {
      const path = url.pathname.replace(/\/+$/, '') || '/';

      if (path === '/entries' && request.method === 'GET') return listPublic(url, env, cors);
      if (path === '/entries' && request.method === 'POST') return createEntry(request, env, cors);
      if (path === '/thoughts' && request.method === 'GET') return listThoughts(url, env, cors);
      if (path === '/hearts' && request.method === 'POST') return heart(request, env, cors);
      if (path === '/counter' && request.method === 'GET') return counter(env, cors, false);
      if (path === '/counter/hit' && request.method === 'POST') return counter(env, cors, true);
      const ts = path.match(/^\/tablet\/state\/([a-z0-9-]{1,32})$/);
      if (ts && request.method === 'GET') return getTablet(ts[1], url, env, cors);
      if (path === '/tablet/ov' && request.method === 'GET') return ojpDepartures(url, env, cors);
      if (path === '/tablet/auto' && request.method === 'GET') return carRoutes(env, cors);

      if (path.startsWith('/admin/')) {
        if (!(await isAdmin(request, env))) return json({ error: 'Nicht berechtigt.' }, 401, cors);
        if (path === '/admin/entries' && request.method === 'GET') return listAdmin(env, cors);
        const m = path.match(/^\/admin\/entries\/(\d+)(\/approve)?$/);
        if (m && m[2] && request.method === 'POST') return approve(+m[1], env, cors);
        if (m && !m[2] && request.method === 'DELETE') return remove(+m[1], env, cors);
        if (path === '/admin/thoughts' && request.method === 'POST') return createThought(request, env, cors);
        const t = path.match(/^\/admin\/thoughts\/(\d+)$/);
        if (t && request.method === 'PUT') return updateThought(+t[1], request, env, cors);
        if (t && request.method === 'DELETE') return deleteThought(+t[1], env, cors);
        if (path === '/admin/check' && request.method === 'GET') return json({ ok: true }, 200, cors);
        const ta = path.match(/^\/admin\/tablet\/state\/([a-z0-9-]{1,32})$/);
        if (ta && request.method === 'PUT') return putTablet(ta[1], request, env, cors);
      }

      if (path === '/') return json({ ok: true, service: 'sandroleone.ch Gästebuch' }, 200, cors);
      return json({ error: 'Nicht gefunden.' }, 404, cors);
    } catch (err) {
      console.error(err);
      return json({ error: 'Serverfehler.' }, 500, cors);
    }
  }
};

// ---------- Öffentlich ----------
async function listPublic(url, env, cors) {
  const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10) || 1);
  const { results } = await env.DB.prepare(
    'SELECT id, name, message, homepage, hearts, created_at FROM entries WHERE approved = 1 ORDER BY id DESC LIMIT ? OFFSET ?'
  ).bind(PAGE_SIZE + 1, (page - 1) * PAGE_SIZE).all();
  const total = await env.DB.prepare('SELECT COUNT(*) AS n FROM entries WHERE approved = 1').first('n');
  return json({
    entries: results.slice(0, PAGE_SIZE),
    page,
    hasMore: results.length > PAGE_SIZE,
    total
  }, 200, { ...cors, 'Cache-Control': 'no-store' });
}

async function createEntry(request, env, cors) {
  let body;
  try { body = await request.json(); } catch { return json({ error: 'Ungültige Anfrage.' }, 400, cors); }

  // Honeypot: dieses Feld ist für Menschen unsichtbar
  if (body.website) return json({ status: 'pending' }, 201, cors);
  if (typeof body.t !== 'number' || body.t < MIN_FILL_MS) {
    return json({ error: 'Das ging etwas schnell. Versuch es nochmals.' }, 400, cors);
  }

  const name = clean(body.name, LIMITS.name);
  const message = clean(body.message, LIMITS.message, true);
  let homepage = clean(body.homepage, LIMITS.homepage);
  if (!name) return json({ error: 'Bitte gib einen Namen an.' }, 400, cors);
  if (!message) return json({ error: 'Bitte schreib eine Nachricht.' }, 400, cors);
  if (homepage) {
    if (!/^https?:\/\//i.test(homepage)) homepage = 'https://' + homepage;
    try {
      const u = new URL(homepage);
      if (!/^https?:$/.test(u.protocol)) throw 0;
      homepage = u.href;
    } catch { return json({ error: 'Die Homepage-Adresse sieht ungültig aus.' }, 400, cors); }
  }

  // Prüfwerte älter als 24 h entfernen (siehe Datenschutzerklärung)
  await env.DB.prepare(
    "UPDATE entries SET ip_hash = '' WHERE ip_hash != '' AND created_at < strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 day')"
  ).run();

  const ipHash = await hashIp(request, env);
  const recent = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM entries WHERE ip_hash = ? AND created_at > strftime('%Y-%m-%dT%H:%M:%SZ', 'now', ?)"
  ).bind(ipHash, `-${RATE_WINDOW_MIN} minutes`).first('n');
  if (recent >= RATE_MAX) {
    return json({ error: 'Du hast gerade schon geschrieben. Versuch es später nochmals.' }, 429, cors);
  }

  const moderated = env.MODERATION !== 'false';
  await env.DB.prepare(
    'INSERT INTO entries (name, message, homepage, approved, ip_hash) VALUES (?, ?, ?, ?, ?)'
  ).bind(name, message, homepage || null, moderated ? 0 : 1, ipHash).run();

  return json({ status: moderated ? 'pending' : 'published' }, 201, cors);
}

// ---------- Herzen ----------
const HEART_TABLES = { entry: 'entries', thought: 'thoughts' };

async function heart(request, env, cors) {
  let body;
  try { body = await request.json(); } catch { return json({ error: 'Ungültige Anfrage.' }, 400, cors); }
  const table = HEART_TABLES[body.kind];
  const id = Number.isInteger(body.id) ? body.id : 0;
  if (!table || id < 1) return json({ error: 'Ungültige Anfrage.' }, 400, cors);

  const visible = table === 'entries' ? ' AND approved = 1' : '';
  const exists = await env.DB.prepare(`SELECT hearts FROM ${table} WHERE id = ?${visible}`).bind(id).first();
  if (!exists) return json({ error: 'Nicht gefunden.' }, 404, cors);

  const ipHash = await hashIp(request, env);
  const [, ins] = await env.DB.batch([
    env.DB.prepare("DELETE FROM heart_log WHERE created_at < strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 day')"),
    env.DB.prepare('INSERT OR IGNORE INTO heart_log (kind, item_id, ip_hash) VALUES (?, ?, ?)').bind(body.kind, id, ipHash)
  ]);
  const added = ins.meta.changes > 0;
  const hearts = added
    ? await env.DB.prepare(`UPDATE ${table} SET hearts = hearts + 1 WHERE id = ? RETURNING hearts`).bind(id).first('hearts')
    : exists.hearts;
  return json({ hearts, added }, 200, cors);
}

// ---------- Besucherzähler ----------
async function counter(env, cors, hit) {
  const visits = hit
    ? await env.DB.prepare("UPDATE counters SET value = value + 1 WHERE name = 'visits' RETURNING value").first('value')
    : await env.DB.prepare("SELECT value FROM counters WHERE name = 'visits'").first('value');
  return json({ visits: visits || 0 }, 200, { ...cors, 'Cache-Control': 'no-store' });
}

// ---------- Tablet-Anzeigen ----------
const TABLET_MAX = 32000; // Zeichen JSON pro Raum

async function getTablet(room, url, env, cors) {
  const noStore = { ...cors, 'Cache-Control': 'no-store' };
  const row = await env.DB.prepare('SELECT data, updated_at FROM tablet_state WHERE room = ?').bind(room).first();
  if (!row) return json({ data: null, updated_at: null }, 200, noStore);
  if (url.searchParams.get('since') === row.updated_at) return json({ unchanged: true, updated_at: row.updated_at }, 200, noStore);
  // data ist bereits geprüftes JSON und wird unverändert eingesetzt
  return new Response(`{"updated_at":${JSON.stringify(row.updated_at)},"data":${row.data}}`, {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...noStore }
  });
}

async function putTablet(room, request, env, cors) {
  let body;
  try { body = await request.json(); } catch { return json({ error: 'Ungültige Anfrage.' }, 400, cors); }
  const d = body && body.data;
  if (!d || typeof d !== 'object' || Array.isArray(d)) return json({ error: 'Ungültige Daten.' }, 400, cors);
  const text = JSON.stringify(d);
  if (text.length > TABLET_MAX) return json({ error: 'Zu viele Daten.' }, 413, cors);
  const updated = await env.DB.prepare(
    `INSERT INTO tablet_state (room, data, updated_at) VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
     ON CONFLICT (room) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at
     RETURNING updated_at`
  ).bind(room, text).first('updated_at');
  return json({ ok: true, updated_at: updated }, 200, cors);
}

// ---------- ÖV-Abfahrten (OJP 2.0) ----------
const OJP_URL = 'https://api.opentransportdata.swiss/ojp20';
const OJP_CACHE_S = 30;

async function ojpDepartures(url, env, cors) {
  const noStore = { ...cors, 'Cache-Control': 'no-store' };
  if (!env.OJP_API_KEY) return json({ error: 'OJP nicht eingerichtet.' }, 503, noStore);
  const id = url.searchParams.get('id') || '';
  if (!/^\d{7}$/.test(id)) return json({ error: 'Ungültige Haltestelle.' }, 400, noStore);
  const limit = Math.min(20, Math.max(1, parseInt(url.searchParams.get('limit') || '12', 10) || 12));

  // Kurz zwischenspeichern, damit mehrere Geräte das Kontingent nicht aufbrauchen
  const cacheKey = new Request(`https://ojp-cache.internal/${id}/${limit}`);
  const cache = caches.default;
  const hit = await cache.match(cacheKey);
  if (hit) {
    const body = await hit.text();
    return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', ...noStore } });
  }

  const now = new Date().toISOString();
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<OJP xmlns="http://www.vdv.de/ojp" xmlns:siri="http://www.siri.org.uk/siri" version="2.0">
  <OJPRequest>
    <siri:ServiceRequest>
      <siri:RequestTimestamp>${now}</siri:RequestTimestamp>
      <siri:RequestorRef>sandroleone_tafel</siri:RequestorRef>
      <OJPStopEventRequest>
        <siri:RequestTimestamp>${now}</siri:RequestTimestamp>
        <siri:MessageIdentifier>SER-${Date.now()}</siri:MessageIdentifier>
        <Location>
          <PlaceRef>
            <StopPlaceRef>${id}</StopPlaceRef>
            <Name><Text>${id}</Text></Name>
          </PlaceRef>
          <DepArrTime>${now}</DepArrTime>
        </Location>
        <Params>
          <NumberOfResults>${limit}</NumberOfResults>
          <StopEventType>departure</StopEventType>
          <IncludePreviousCalls>false</IncludePreviousCalls>
          <IncludeOnwardCalls>false</IncludeOnwardCalls>
          <UseRealtimeData>full</UseRealtimeData>
        </Params>
      </OJPStopEventRequest>
    </siri:ServiceRequest>
  </OJPRequest>
</OJP>`;

  const r = await fetch(OJP_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/xml', 'Authorization': `Bearer ${env.OJP_API_KEY}`, 'User-Agent': 'sandroleone.ch Tafel' },
    body: xml
  });
  const text = await r.text();
  if (!r.ok) {
    console.error('OJP', r.status, text.slice(0, 500));
    return json({ error: `OJP antwortet mit ${r.status}.` }, 502, noStore);
  }

  const departures = parseStopEvents(text);
  const body = JSON.stringify({ source: 'ojp', id, departures });
  await cache.put(cacheKey, new Response(body, { headers: { 'Cache-Control': `max-age=${OJP_CACHE_S}` } }));
  return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', ...noStore } });
}

// Kleiner XML-Leser für OJP-Antworten (Workers haben keinen DOMParser). Namensraum-Präfixe werden ignoriert.
function xmlBlocks(xml, tag) {
  const re = new RegExp(`<(?:[\\w-]+:)?${tag}\\b[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?${tag}>`, 'g');
  const out = []; let m;
  while ((m = re.exec(xml))) out.push(m[1]);
  return out;
}
function xmlFirst(xml, tag) { const b = xmlBlocks(xml, tag); return b.length ? b[0] : ''; }
function xmlText(xml, tag) {
  const inner = xmlFirst(xml, tag);
  const t = xmlFirst(inner, 'Text');
  return decodeXml((t || inner).replace(/<[^>]+>/g, '').trim());
}
function decodeXml(s) {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

function parseStopEvents(xml) {
  return xmlBlocks(xml, 'StopEventResult').map(res => {
    const call = xmlFirst(xmlFirst(res, 'ThisCall'), 'CallAtStop');
    const dep = xmlFirst(call, 'ServiceDeparture');
    const svc = xmlFirst(res, 'Service');
    const planned = Date.parse(xmlText(dep, 'TimetabledTime'));
    const est = Date.parse(xmlText(dep, 'EstimatedTime'));
    const pub = xmlText(svc, 'PublishedServiceName');
    const short = xmlText(xmlFirst(svc, 'Mode'), 'ShortName');
    const plannedQuay = xmlText(call, 'PlannedQuay');
    const estQuay = xmlText(call, 'EstimatedQuay');
    const cancelled = /^true$/i.test(xmlText(svc, 'Cancelled')) || /^true$/i.test(xmlText(call, 'NotServicedStop'));
    return {
      planned: isNaN(planned) ? null : planned,
      estimated: isNaN(est) ? null : est,
      line: /^[A-Za-z]/.test(pub) ? pub : (short || '') + pub,
      to: xmlText(svc, 'DestinationText'),
      platform: estQuay || plannedQuay,
      platformChanged: !!(estQuay && plannedQuay && estQuay !== plannedQuay),
      plannedPlatform: plannedQuay,
      cancelled
    };
  }).filter(d => d.planned);
}

// ---------- Auto-Fahrzeiten (TomTom) ----------
// Feste Strecken, damit niemand fremdes über diese Route das Kontingent aufbrauchen kann.
// Start: Ortsmitte Arnegg; Ziele: Bahnhöfe. Bei Bedarf hier anpassen.
const CAR_ORIGIN = { lat: 47.4436, lon: 9.2508 };
const CAR_ROUTES = [
  { key: 'wil', name: 'Wil', lat: 47.4626, lon: 9.0422 },
  { key: 'wattwil', name: 'Wattwil', lat: 47.2998, lon: 9.0868 }
];
const CAR_CACHE_S = 300;

async function carRoutes(env, cors) {
  const noStore = { ...cors, 'Cache-Control': 'no-store' };
  if (!env.TOMTOM_API_KEY) return json({ error: 'TomTom nicht eingerichtet.' }, 503, noStore);

  const cacheKey = new Request('https://auto-cache.internal/routes');
  const cache = caches.default;
  const hit = await cache.match(cacheKey);
  if (hit) return new Response(await hit.text(), { headers: { 'Content-Type': 'application/json; charset=utf-8', ...noStore } });

  const routes = await Promise.all(CAR_ROUTES.map(async rt => {
    const q = new URLSearchParams({
      key: env.TOMTOM_API_KEY, traffic: 'true', travelMode: 'car', routeType: 'fastest',
      departAt: 'now', computeTravelTimeFor: 'all', sectionType: 'traffic', routeRepresentation: 'summaryOnly'
    });
    const u = `https://api.tomtom.com/routing/1/calculateRoute/${CAR_ORIGIN.lat},${CAR_ORIGIN.lon}:${rt.lat},${rt.lon}/json?${q}`;
    try {
      const r = await fetch(u);
      if (!r.ok) { console.error('TomTom', rt.key, r.status, (await r.text()).slice(0, 300)); return { key: rt.key, name: rt.name, error: r.status }; }
      const j = await r.json();
      const route = (j.routes || [])[0];
      if (!route) return { key: rt.key, name: rt.name, error: 'keine Route' };
      const s = route.summary || {};
      const traffic = (route.sections || []).filter(x => x.sectionType === 'TRAFFIC');
      const count = cat => traffic.filter(x => x.simpleCategory === cat).length;
      const worst = traffic.slice().sort((a, b) => (b.delayInSeconds || 0) - (a.delayInSeconds || 0))[0];
      return {
        key: rt.key,
        name: rt.name,
        minutes: Math.round((s.travelTimeInSeconds || 0) / 60),
        delayMinutes: Math.round((s.trafficDelayInSeconds || 0) / 60),
        freeFlowMinutes: s.noTrafficTravelTimeInSeconds ? Math.round(s.noTrafficTravelTimeInSeconds / 60) : null,
        km: Math.round((s.lengthInMeters || 0) / 100) / 10,
        jams: count('JAM'),
        roadworks: count('ROAD_WORK'),
        closures: count('ROAD_CLOSURE'),
        worst: worst ? { category: worst.simpleCategory || 'OTHER', delayMinutes: Math.round((worst.delayInSeconds || 0) / 60) } : null
      };
    } catch (e) {
      console.error('TomTom', rt.key, e);
      return { key: rt.key, name: rt.name, error: 'nicht erreichbar' };
    }
  }));

  const body = JSON.stringify({ source: 'tomtom', updated: new Date().toISOString(), routes });
  if (routes.every(r => !r.error)) {
    await cache.put(cacheKey, new Response(body, { headers: { 'Cache-Control': `max-age=${CAR_CACHE_S}` } }));
  }
  return new Response(body, { headers: { 'Content-Type': 'application/json; charset=utf-8', ...noStore } });
}

// ---------- Gedanken ----------
async function listThoughts(url, env, cors) {
  const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10) || 1);
  const { results } = await env.DB.prepare(
    'SELECT id, text, hearts, created_at, updated_at FROM thoughts ORDER BY id DESC LIMIT ? OFFSET ?'
  ).bind(THOUGHTS_PAGE + 1, (page - 1) * THOUGHTS_PAGE).all();
  return json({ thoughts: results.slice(0, THOUGHTS_PAGE), page, hasMore: results.length > THOUGHTS_PAGE },
    200, { ...cors, 'Cache-Control': 'no-store' });
}

async function readThought(request) {
  try { const b = await request.json(); return clean(b.text, THOUGHT_MAX, true); } catch { return ''; }
}

async function createThought(request, env, cors) {
  const text = await readThought(request);
  if (!text) return json({ error: 'Der Gedanke ist leer.' }, 400, cors);
  const r = await env.DB.prepare('INSERT INTO thoughts (text) VALUES (?)').bind(text).run();
  return json({ ok: true, id: r.meta.last_row_id }, 201, cors);
}

async function updateThought(id, request, env, cors) {
  const text = await readThought(request);
  if (!text) return json({ error: 'Der Gedanke ist leer.' }, 400, cors);
  const r = await env.DB.prepare(
    "UPDATE thoughts SET text = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?"
  ).bind(text, id).run();
  return json({ ok: r.meta.changes > 0 }, r.meta.changes ? 200 : 404, cors);
}

async function deleteThought(id, env, cors) {
  const r = await env.DB.prepare('DELETE FROM thoughts WHERE id = ?').bind(id).run();
  return json({ ok: r.meta.changes > 0 }, r.meta.changes ? 200 : 404, cors);
}

// ---------- Admin ----------
async function listAdmin(env, cors) {
  const { results } = await env.DB.prepare(
    'SELECT id, name, message, homepage, approved, hearts, created_at FROM entries ORDER BY approved ASC, id DESC LIMIT 500'
  ).all();
  return json({ entries: results, moderation: env.MODERATION !== 'false' }, 200, { ...cors, 'Cache-Control': 'no-store' });
}

async function approve(id, env, cors) {
  const r = await env.DB.prepare('UPDATE entries SET approved = 1 WHERE id = ?').bind(id).run();
  return json({ ok: r.meta.changes > 0 }, r.meta.changes ? 200 : 404, cors);
}

async function remove(id, env, cors) {
  const r = await env.DB.prepare('DELETE FROM entries WHERE id = ?').bind(id).run();
  return json({ ok: r.meta.changes > 0 }, r.meta.changes ? 200 : 404, cors);
}

async function isAdmin(request, env) {
  if (!env.ADMIN_PASSWORD) return false;
  const auth = request.headers.get('Authorization') || '';
  const given = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  // Vergleich über Hashes, damit die Laufzeit nicht vom Inhalt abhängt
  const [a, b] = await Promise.all([sha256(given), sha256(env.ADMIN_PASSWORD)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ---------- Hilfsfunktionen ----------
function clean(v, max, multiline = false) {
  if (typeof v !== 'string') return '';
  let s = v.replace(/\r\n?/g, '\n');
  s = multiline ? s.replace(/[^\S\n]+/g, ' ').replace(/\n{3,}/g, '\n\n') : s.replace(/\s+/g, ' ');
  // Steuerzeichen entfernen
  s = s.replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '').trim();
  return s.slice(0, max);
}

// Die IP wird nie gespeichert, nur ein täglich wechselnder Hash davon (für das Rate-Limit)
async function hashIp(request, env) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const day = new Date().toISOString().slice(0, 10);
  return sha256(`${ip}|${day}|${env.ADMIN_PASSWORD || ''}`);
}

async function sha256(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim());
  const h = {
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };
  if (allowed.includes(origin)) h['Access-Control-Allow-Origin'] = origin;
  return h;
}

function json(data, status, headers) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers }
  });
}
