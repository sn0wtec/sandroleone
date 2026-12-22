# sandroleone.ch

Personal website. Static, hosted on GitHub Pages (`CNAME` → sandroleone.ch). The site itself is in German.

- `index.html` + `assets/gang.js` – the walkable corridor (raycaster, vanilla JS, no dependencies)
- `assets/retro.css` – old-school style for the subpages
- `blog/`, `gaestebuch/`, `ueber-mich/`, `archiv/` – subpages behind the doors
- `archiv/2025-sample/` – the original test page

Doors and map are defined at the top of `assets/gang.js` (`map`, `DOORS`).
Local testing: run `python3 -m http.server` in the repo folder, then open http://localhost:8000

## Guestbook

- `gaestebuch-worker/` – API as a Cloudflare Worker with a D1 database
- `.github/workflows/deploy-gaestebuch.yml` – deploys the worker on changes in `gaestebuch-worker/` (or manually via *Run workflow*)
- Required repo secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `GB_ADMIN_PASSWORD`
- Optional repo secrets for the tablet displays: `OJP_API_KEY` (opentransportdata.swiss, live departures), `TOMTOM_API_KEY` (TomTom Routing, travel times)
- Moderation on/off: `MODERATION` in `gaestebuch-worker/wrangler.toml`
- Worker address: `assets/gb-config.js`
- Admin: `/gaestebuch/admin/`

## Thoughts (blog)

- Same worker, table `thoughts` (`migrations/0002_thoughts.sql`)
- Display: `/blog/`, write/edit/delete: `/blog/schreiben/` (same admin password)

Local: `cd gaestebuch-worker && npm install && npx wrangler d1 migrations apply sandroleone-gaestebuch --local && npx wrangler dev`
(local admin password in `.dev.vars`: `ADMIN_PASSWORD=...`), then `/gaestebuch/?api=http://localhost:8787`

## Tablet displays

- `tafel-os9qa6/` – not linked anywhere, `noindex`. Runs on a Nokia T10 in Fully Kiosk Browser
- `status/` – clock, weather (Open-Meteo), public transport departures (OJP via the worker, falls back to transport.opendata.ch), car travel times to Wil and Wattwil (TomTom via the worker). Settings via ⚙ or URL parameters (`?stations=Arnegg,Gossau SG`)
- `strahd/` – Barovia tablet for Curse of Strahd: scene mode (Spotify playlists at the press of a button, controls the active Spotify device; PKCE login in the browser, requires Premium) and fight mode (initiative tracker, state stored locally only). Scenes, player characters and the Spotify client ID live in `strahd/szenen.js`
- Worker routes for the tablets: `/tablet/ov` (OJP departures, 30 s cache), `/tablet/auto` (TomTom travel times, 5 min cache)
- Worker routes `/tablet/state/:room` (table `tablet_state`, `migrations/0005_tablet.sql`) are left over from an earlier remote-control concept and are currently unused

## Other

- `datenschutz/` – privacy policy & legal notice (the note on the wall by the entrance)
- Visitor counter: worker route `/counter`, shown via `assets/counter.js` (`data-visits`)
- Sound in the corridor: synthesised with WebAudio, off by default
