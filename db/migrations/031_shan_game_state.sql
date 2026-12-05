-- Durable game records. Wallet changes will only be enabled once the whole
-- round and recovery flow is implemented in a single transaction.
CREATE TABLE IF NOT EXISTS shan_banker_turns (
  id INTEGER PRIMARY KEY,
  room_id INTEGER NOT NULL REFERENCES shan_rooms(id),
  banker_user_id INTEGER REFERENCES users(id),
  banker_is_bot INTEGER NOT NULL CHECK (banker_is_bot IN (0, 1)),
  initial_bankroll INTEGER NOT NULL CHECK (initial_bankroll >= 5000),
  remaining_bankroll INTEGER NOT NULL CHECK (remaining_bankroll >= 0),
  hands_played INTEGER NOT NULL DEFAULT 0 CHECK (hands_played BETWEEN 0 AND 5),
  commission INTEGER NOT NULL DEFAULT 0 CHECK (commission >= 0),
  status TEXT NOT NULL CHECK (status IN ('active', 'finished')),
  rules_accepted_at TEXT,
  disconnected_at_ms INTEGER,
  banker_taken_over INTEGER NOT NULL DEFAULT 0 CHECK (banker_taken_over IN (0, 1)),
  forfeited_bankroll INTEGER NOT NULL DEFAULT 0 CHECK (forfeited_bankroll >= 0),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at TEXT,
  CHECK ((banker_is_bot = 1 AND banker_user_id IS NULL) OR (banker_is_bot = 0 AND banker_user_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS shan_one_active_turn ON shan_banker_turns(room_id) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS shan_hands (
  id INTEGER PRIMARY KEY,
  turn_id INTEGER NOT NULL REFERENCES shan_banker_turns(id),
  hand_number INTEGER NOT NULL CHECK (hand_number BETWEEN 1 AND 5),
  status TEXT NOT NULL CHECK (status IN ('betting', 'playing', 'settled')),
  -- Server-only state: never include this column in a player-facing response.
  private_state TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  settled_at TEXT,
  UNIQUE(turn_id, hand_number)
);

CREATE TABLE IF NOT EXISTS shan_bets (
  id INTEGER PRIMARY KEY,
  hand_id INTEGER NOT NULL REFERENCES shan_hands(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  request_id TEXT NOT NULL,
  stake INTEGER NOT NULL CHECK (stake > 0),
  reserved INTEGER NOT NULL CHECK (reserved >= stake),
  payout INTEGER NOT NULL DEFAULT 0 CHECK (payout >= 0),
  fee INTEGER NOT NULL DEFAULT 0 CHECK (fee >= 0),
  outcome TEXT CHECK (outcome IN ('win', 'loss')),
  multiplier INTEGER CHECK (multiplier BETWEEN 1 AND 3),
  settled_banker_cards TEXT,
  settled_player_cards TEXT,
  status TEXT NOT NULL CHECK (status IN ('held', 'settled', 'refunded')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(user_id, request_id),
  UNIQUE(hand_id, user_id)
);

-- Players who accept during a hand join the room now but play from the next hand.
ALTER TABLE shan_room_members ADD COLUMN wait_for_hand_id INTEGER REFERENCES shan_hands(id);

UPDATE settings SET value = 31 WHERE key = 'schema_version';
