-- ပိုကာ public tables seat up to six. SQLite cannot widen a CHECK in place, so rebuild the room table.
PRAGMA foreign_keys = OFF;

CREATE TABLE myanmar_rummy_rooms_new (
  id INTEGER PRIMARY KEY,
  owner_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL CHECK(kind IN ('public', 'private')),
  name TEXT NOT NULL,
  seats INTEGER NOT NULL CHECK(seats BETWEEN 3 AND 6),
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'closed')),
  settings_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO myanmar_rummy_rooms_new(id, owner_id, kind, name, seats, status, settings_json, created_at)
SELECT id, owner_id, kind, name, seats, status, settings_json, created_at FROM myanmar_rummy_rooms;

DROP TABLE myanmar_rummy_rooms;
ALTER TABLE myanmar_rummy_rooms_new RENAME TO myanmar_rummy_rooms;

PRAGMA foreign_keys = ON;

UPDATE settings SET value = '51', updated_at = datetime('now') WHERE key = 'schema_version';
