-- ရာရှင် (Russian / 13-card poker), the third game of the house.
--
-- It is its own game and keeps its own tables. There is no turn-by-turn play here: a game is one
-- deal, then every player arranges their thirteen cards into three hands at the same time, then the
-- table is locked and every hand is turned face up (docs/russian-plan.md).
--
-- THE MONEY IS NOT HERE YET. This migration carries the game itself — the tables, the deal, the
-- arrangement and the showdown. Units, scoops, naturals, the payout matrix and the wallet holds are
-- a later migration, so nothing in here charges a player anything.
--
-- russian_rooms       a table. kind='private' is one a player opened and may shut; kind='public' is
--                     the admin's, open to anybody from the lobby. mode says how a game at it is
--                     compared: 'all_pairs' everybody with everybody, 'vs_dealer' everybody with
--                     the dealer only (which is where ဒိုင်ဖမ်းခြင်း comes in).
-- russian_games       one game at a table. private_state holds the thirteen cards of every seat and
--                     what each has arranged so far, and is NEVER served to a client as it stands:
--                     until the lock a player is shown their own cards and nothing but whether the
--                     others have finished (services/russian-game.js).
-- russian_game_seats  a player in a game: the arrangement as it stood at the lock, so a showdown
--                     can be read back exactly as it was, and whether they fouled.

CREATE TABLE IF NOT EXISTS russian_rooms (
  id INTEGER PRIMARY KEY,
  owner_id INTEGER NOT NULL REFERENCES users(id),
  name TEXT,
  kind TEXT NOT NULL DEFAULT 'private' CHECK(kind IN ('private', 'public')),
  mode TEXT NOT NULL DEFAULT 'all_pairs' CHECK(mode IN ('all_pairs', 'vs_dealer')),
  seats INTEGER NOT NULL DEFAULT 4 CHECK(seats BETWEEN 2 AND 4),
  -- How long a player has to arrange thirteen cards. Longer than any window in the other two
  -- games, because this one asks the player to think rather than to answer.
  arrange_seconds INTEGER NOT NULL DEFAULT 120 CHECK(arrange_seconds BETWEEN 30 AND 300),
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'closed')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  closed_at TEXT
);
CREATE INDEX IF NOT EXISTS russian_rooms_open ON russian_rooms(status, kind);

CREATE TABLE IF NOT EXISTS russian_room_members (
  room_id INTEGER NOT NULL REFERENCES russian_rooms(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  joined_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (room_id, user_id)
);

CREATE TABLE IF NOT EXISTS russian_games (
  id INTEGER PRIMARY KEY,
  room_id INTEGER NOT NULL REFERENCES russian_rooms(id),
  -- arranging: the cards are out and every seat is arranging its own thirteen.
  -- showdown:  the table is locked and every hand is face up, for showdown_until_ms.
  -- settled:   the reveal is over and the table is free for the next game.
  status TEXT NOT NULL DEFAULT 'arranging' CHECK(status IN ('arranging', 'showdown', 'settled')),
  -- The terms, copied from the room when the cards came out: the admin or the owner changing the
  -- room afterwards cannot change a game already being played.
  mode TEXT NOT NULL CHECK(mode IN ('all_pairs', 'vs_dealer')),
  dealer_user_id INTEGER REFERENCES users(id),
  -- The rule switches this game was dealt under, as JSON: { wheel }. Read by the hand reader
  -- (services/russian-hands.js) and never by anything else.
  rules_json TEXT NOT NULL,
  private_state TEXT NOT NULL,
  arrange_deadline_ms INTEGER NOT NULL,
  -- Who locked the table and why. ဒိုင်ဖမ်းခြင်း is an event, not a phase, so it is recorded here
  -- rather than as a status: a status cannot say who called the table.
  locked_at TEXT,
  locked_by INTEGER REFERENCES users(id),
  lock_reason TEXT CHECK(lock_reason IN ('dealer', 'all_submitted', 'timeout')),
  showdown_until_ms INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  settled_at TEXT
);
-- One live game per table, guaranteed by the database rather than by a check in code.
CREATE UNIQUE INDEX IF NOT EXISTS russian_one_game_per_room
  ON russian_games(room_id) WHERE status IN ('arranging', 'showdown');

CREATE TABLE IF NOT EXISTS russian_game_seats (
  game_id INTEGER NOT NULL REFERENCES russian_games(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  seat INTEGER NOT NULL CHECK(seat BETWEEN 0 AND 3),
  -- The arrangement as it stood at the lock. Written once, by the lock, and never changed: a
  -- showdown anybody can argue with is no showdown at all.
  top_json TEXT,
  middle_json TEXT,
  bottom_json TEXT,
  submitted_at TEXT,
  -- The player never finished, so the house arranged for them (services/russian-bot.js).
  auto_arranged INTEGER NOT NULL DEFAULT 0 CHECK(auto_arranged IN (0, 1)),
  fouled INTEGER CHECK(fouled IN (0, 1)),
  foul_reason TEXT,
  PRIMARY KEY (game_id, user_id)
);

UPDATE settings SET value = 43 WHERE key = 'schema_version';
