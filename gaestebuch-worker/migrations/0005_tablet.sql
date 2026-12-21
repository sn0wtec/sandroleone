-- Zustand der Tablet-Anzeigen (z. B. Strahd-Begleiter), ein JSON-Dokument pro Raum
CREATE TABLE IF NOT EXISTS tablet_state (
  room       TEXT PRIMARY KEY,
  data       TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
