-- Widen shan_bets.multiplier so admin-configured အဆ (up to 20×) can be stored.
-- Trips already pay 5× in code; the old CHECK (1..3) blocked that write.
PRAGMA foreign_keys = OFF;
BEGIN IMMEDIATE;
CREATE TABLE shan_bets_new (
  id INTEGER PRIMARY KEY,
  hand_id INTEGER NOT NULL REFERENCES shan_hands(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  request_id TEXT NOT NULL,
  stake INTEGER NOT NULL CHECK (stake > 0),
  reserved INTEGER NOT NULL CHECK (reserved >= stake),
  payout INTEGER NOT NULL DEFAULT 0 CHECK (payout >= 0),
  fee INTEGER NOT NULL DEFAULT 0 CHECK (fee >= 0),
  outcome TEXT CHECK (outcome IN ('win', 'loss')),
  multiplier INTEGER CHECK (multiplier BETWEEN 1 AND 20),
  settled_banker_cards TEXT,
  settled_player_cards TEXT,
  status TEXT NOT NULL CHECK (status IN ('held', 'settled', 'refunded')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(user_id, request_id),
  UNIQUE(hand_id, user_id)
);
INSERT INTO shan_bets_new SELECT * FROM shan_bets;
DROP TABLE shan_bets;
ALTER TABLE shan_bets_new RENAME TO shan_bets;
UPDATE settings SET value = '53', updated_at = datetime('now') WHERE key = 'schema_version';
COMMIT;
PRAGMA foreign_keys = ON;
