-- ရာရှင် settlement: what a table is played for, and what a finished game did to every wallet at it.
--
-- Migration 043 carried the game itself and no money at all. This one adds the money
-- (docs/russian-plan.md, services/russian-scoring.js):
--
--   top_rate / middle_rate / bottom_rate     points the winner of that tier collects. Each of the
--                                            three hands has its own figure, because the back is
--                                            worth more to win than the front.
--   top_trips_times                          the အဆ for ထိပ်သုံး — three of a kind in the three-card
--                                            hand, the only hand there worth more than a win.
--   quads_times / straight_flush_times       the အဆ for လေးချပ် and စထရိတ်ဖလပ် in either five-card
--                                            hand. THE WINNER's hand decides which အဆ is paid.
--
-- Who sets them is the point of the split:
--
--   kind='public'   the admin's figures (`russian_settings`), for the house's own tables;
--   kind='private'  the player who opened the table sets them, inside the ceilings the admin set.
--
-- A game copies the figures off its room when the cards come out, so changing a room cannot change
-- a game already being played. Every rate defaults to 0 — a table set up before this migration goes
-- on costing nothing, and a table played for nothing still plays.

ALTER TABLE russian_rooms ADD COLUMN top_rate INTEGER NOT NULL DEFAULT 0;
ALTER TABLE russian_rooms ADD COLUMN middle_rate INTEGER NOT NULL DEFAULT 0;
ALTER TABLE russian_rooms ADD COLUMN bottom_rate INTEGER NOT NULL DEFAULT 0;
ALTER TABLE russian_rooms ADD COLUMN top_trips_times INTEGER NOT NULL DEFAULT 1;
ALTER TABLE russian_rooms ADD COLUMN quads_times INTEGER NOT NULL DEFAULT 1;
ALTER TABLE russian_rooms ADD COLUMN straight_flush_times INTEGER NOT NULL DEFAULT 1;

ALTER TABLE russian_games ADD COLUMN top_rate INTEGER NOT NULL DEFAULT 0;
ALTER TABLE russian_games ADD COLUMN middle_rate INTEGER NOT NULL DEFAULT 0;
ALTER TABLE russian_games ADD COLUMN bottom_rate INTEGER NOT NULL DEFAULT 0;
ALTER TABLE russian_games ADD COLUMN top_trips_times INTEGER NOT NULL DEFAULT 1;
ALTER TABLE russian_games ADD COLUMN quads_times INTEGER NOT NULL DEFAULT 1;
ALTER TABLE russian_games ADD COLUMN straight_flush_times INTEGER NOT NULL DEFAULT 1;
ALTER TABLE russian_games ADD COLUMN fee_percent INTEGER NOT NULL DEFAULT 0;

-- What was held out of this seat's wallet when the cards came out — the worst the table could ask
-- of it — and, once the game is over, what it actually came to and what the house took of it.
ALTER TABLE russian_game_seats ADD COLUMN reserved INTEGER NOT NULL DEFAULT 0;
ALTER TABLE russian_game_seats ADD COLUMN delta INTEGER;
ALTER TABLE russian_game_seats ADD COLUMN fee INTEGER;

-- Why a player paid what they paid, pair by pair and tier by tier. In a money game "show me" has to
-- have an answer, and recomputing a settlement months later out of the cards is not an answer.
CREATE TABLE IF NOT EXISTS russian_game_pairs (
  game_id INTEGER NOT NULL REFERENCES russian_games(id),
  a_user_id INTEGER NOT NULL REFERENCES users(id),
  b_user_id INTEGER NOT NULL REFERENCES users(id),
  -- +1 a won the tier, -1 b won it, 0 a tie — and what that tier was worth, the အဆ already in it.
  top INTEGER NOT NULL CHECK(top BETWEEN -1 AND 1),
  middle INTEGER NOT NULL CHECK(middle BETWEEN -1 AND 1),
  bottom INTEGER NOT NULL CHECK(bottom BETWEEN -1 AND 1),
  top_points INTEGER NOT NULL,
  middle_points INTEGER NOT NULL,
  bottom_points INTEGER NOT NULL,
  reason TEXT NOT NULL CHECK(reason IN ('tiers', 'foul')),
  -- What a took off b. b's side of it is this figure negated; it is written once, not twice.
  points INTEGER NOT NULL,
  PRIMARY KEY (game_id, a_user_id, b_user_id)
);

UPDATE settings SET value = 44 WHERE key = 'schema_version';
