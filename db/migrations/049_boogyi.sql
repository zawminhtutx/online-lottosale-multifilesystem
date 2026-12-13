-- ဘူကြီး (Boo Gyi): five-card banker game. Seats 2–6, each player vs ဒိုင်.
-- Big 2 tables stay untouched; this is its own game module.

CREATE TABLE IF NOT EXISTS boogyi_rooms (
  id INTEGER PRIMARY KEY,
  owner_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL DEFAULT 'private' CHECK(kind IN ('private', 'public')),
  seats INTEGER NOT NULL DEFAULT 6 CHECK(seats BETWEEN 2 AND 6),
  bet_min INTEGER NOT NULL DEFAULT 100 CHECK(bet_min >= 0),
  bet_max INTEGER NOT NULL DEFAULT 10000 CHECK(bet_max >= 0),
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'closed')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  closed_at TEXT
);
CREATE INDEX IF NOT EXISTS boogyi_rooms_open ON boogyi_rooms(status, kind);

CREATE TABLE IF NOT EXISTS boogyi_room_members (
  room_id INTEGER NOT NULL REFERENCES boogyi_rooms(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  joined_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (room_id, user_id)
);

-- status: banker_ask → betting → arranging → showdown → settled
CREATE TABLE IF NOT EXISTS boogyi_games (
  id INTEGER PRIMARY KEY,
  room_id INTEGER NOT NULL REFERENCES boogyi_rooms(id),
  status TEXT NOT NULL DEFAULT 'banker_ask'
    CHECK(status IN ('banker_ask', 'betting', 'arranging', 'showdown', 'settled')),
  bet_min INTEGER NOT NULL CHECK(bet_min >= 0),
  bet_max INTEGER NOT NULL CHECK(bet_max >= 0),
  banker_user_id INTEGER REFERENCES users(id),
  private_state TEXT NOT NULL,
  phase_deadline_ms INTEGER,
  showdown_until_ms INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  settled_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS boogyi_one_active_game_per_room
  ON boogyi_games(room_id) WHERE status IN ('banker_ask', 'betting', 'arranging', 'showdown');

CREATE TABLE IF NOT EXISTS boogyi_game_seats (
  game_id INTEGER NOT NULL REFERENCES boogyi_games(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  seat INTEGER NOT NULL CHECK(seat BETWEEN 0 AND 5),
  reserved INTEGER NOT NULL DEFAULT 0 CHECK(reserved >= 0),
  bet INTEGER,
  want_banker INTEGER CHECK(want_banker IN (0, 1)),
  submitted INTEGER NOT NULL DEFAULT 0 CHECK(submitted IN (0, 1)),
  auto_arranged INTEGER NOT NULL DEFAULT 0 CHECK(auto_arranged IN (0, 1)),
  top_json TEXT,
  bottom_json TEXT,
  valid_bottom INTEGER,
  poke INTEGER,
  doubled INTEGER,
  delta INTEGER,
  PRIMARY KEY (game_id, user_id)
);

UPDATE settings SET value = 49 WHERE key = 'schema_version';
