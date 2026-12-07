-- Big 2 (ဘစ်ဂျူး), the second game of the house.
--
-- It is its own game, not a variant of ရှမ်းကိုးမီး, and keeps its own tables: there is no banker, a
-- table seats two to four players, and a game ends when somebody plays their last card. The players
-- settle with each other out of the same game point wallet, and the house takes a cut of winnings
-- (services/big2-settlement.js).
--
-- big2_rooms       a table. kind='private' is one a player opened and may shut; kind='public' is the
--                  admin's, open to anybody from the lobby. per_card / base_stake / settle_all are
--                  what a game there is played for, within the limits the admin sets.
-- big2_games       one game at a table. private_state holds the hands, the cards on the table and
--                  whose turn it is, and is never served to a client as it stands — each player is
--                  shown their own hand and everybody else's count (routes/big2.js).
-- big2_game_seats  a player in a game: what was held out of their wallet when the cards came out,
--                  and, once it is over, what the game cost or paid them. Every figure a player is
--                  owed can be read back from here.

CREATE TABLE IF NOT EXISTS big2_rooms (
  id INTEGER PRIMARY KEY,
  owner_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL DEFAULT 'private' CHECK(kind IN ('private', 'public')),
  seats INTEGER NOT NULL DEFAULT 4 CHECK(seats BETWEEN 2 AND 4),
  per_card INTEGER NOT NULL DEFAULT 0 CHECK(per_card >= 0),
  base_stake INTEGER NOT NULL DEFAULT 0 CHECK(base_stake >= 0),
  settle_all INTEGER NOT NULL DEFAULT 0 CHECK(settle_all IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'closed')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  closed_at TEXT
);
CREATE INDEX IF NOT EXISTS big2_rooms_open ON big2_rooms(status, kind);

CREATE TABLE IF NOT EXISTS big2_room_members (
  room_id INTEGER NOT NULL REFERENCES big2_rooms(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  joined_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (room_id, user_id)
);

CREATE TABLE IF NOT EXISTS big2_games (
  id INTEGER PRIMARY KEY,
  room_id INTEGER NOT NULL REFERENCES big2_rooms(id),
  status TEXT NOT NULL DEFAULT 'playing' CHECK(status IN ('playing', 'settled')),
  -- What this game is played for, copied from the room when the cards come out: changing the room
  -- afterwards cannot change a game already being played.
  per_card INTEGER NOT NULL CHECK(per_card >= 0),
  base_stake INTEGER NOT NULL CHECK(base_stake >= 0),
  settle_all INTEGER NOT NULL CHECK(settle_all IN (0, 1)),
  fee_percent INTEGER NOT NULL CHECK(fee_percent BETWEEN 0 AND 100),
  private_state TEXT NOT NULL,
  winner_user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  settled_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS big2_one_game_per_room ON big2_games(room_id) WHERE status = 'playing';

CREATE TABLE IF NOT EXISTS big2_game_seats (
  game_id INTEGER NOT NULL REFERENCES big2_games(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  seat INTEGER NOT NULL CHECK(seat BETWEEN 0 AND 3),
  reserved INTEGER NOT NULL CHECK(reserved >= 0),
  cards_left INTEGER,
  penalty INTEGER,
  delta INTEGER,
  fee INTEGER,
  PRIMARY KEY (game_id, user_id)
);

UPDATE settings SET value = 42 WHERE key = 'schema_version';
