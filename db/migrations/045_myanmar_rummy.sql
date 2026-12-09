-- ပိုကာ persistence only. No game is enabled and no existing wallet or table is modified.
CREATE TABLE IF NOT EXISTS myanmar_rummy_rooms (
  id INTEGER PRIMARY KEY,
  owner_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL CHECK(kind IN ('public', 'private')),
  name TEXT NOT NULL,
  seats INTEGER NOT NULL CHECK(seats BETWEEN 3 AND 5),
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'closed')),
  settings_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS myanmar_rummy_members (
  room_id INTEGER NOT NULL REFERENCES myanmar_rummy_rooms(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  joined_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY(room_id, user_id)
);

-- state_json is private server data; never return it directly from an API or WebSocket.
CREATE TABLE IF NOT EXISTS myanmar_rummy_rounds (
  id INTEGER PRIMARY KEY,
  room_id INTEGER NOT NULL REFERENCES myanmar_rummy_rooms(id),
  phase TEXT NOT NULL CHECK(phase IN ('turn_draw', 'turn_discard', 'scoring_pending',
    'needs_resolution', 'settled', 'cancelled')),
  revision INTEGER NOT NULL DEFAULT 0 CHECK(revision >= 0),
  deadline_ms INTEGER,
  state_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS myanmar_rummy_one_active_round ON myanmar_rummy_rounds(room_id)
  WHERE phase IN ('turn_draw', 'turn_discard', 'scoring_pending', 'needs_resolution');
CREATE INDEX IF NOT EXISTS myanmar_rummy_deadlines ON myanmar_rummy_rounds(phase, deadline_ms);

-- Holds are written together with the deal. They cannot be released without the future, approved
-- settlement workflow; no public route is wired to start a paid round yet.
CREATE TABLE IF NOT EXISTS myanmar_rummy_reservations (
  round_id INTEGER NOT NULL REFERENCES myanmar_rummy_rounds(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  points INTEGER NOT NULL CHECK(points >= 0),
  PRIMARY KEY(round_id, user_id)
);

-- Exactly one replacement round can be linked to a settled wrong show, even after retries.
CREATE TABLE IF NOT EXISTS myanmar_rummy_restarts (
  previous_round_id INTEGER PRIMARY KEY REFERENCES myanmar_rummy_rounds(id),
  next_round_id INTEGER NOT NULL UNIQUE REFERENCES myanmar_rummy_rounds(id)
);

-- Per-round server heartbeat; last activity is durable across process restarts.
CREATE TABLE IF NOT EXISTS myanmar_rummy_presence (
  round_id INTEGER NOT NULL REFERENCES myanmar_rummy_rounds(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  last_seen_ms INTEGER NOT NULL,
  PRIMARY KEY(round_id, user_id)
);

UPDATE settings SET value = 45 WHERE key = 'schema_version';
