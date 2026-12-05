-- Run while the application is stopped. Preserve all turn IDs and foreign keys.
PRAGMA foreign_keys = OFF;
BEGIN IMMEDIATE;
CREATE TABLE shan_banker_turns_new (
  id INTEGER PRIMARY KEY, room_id INTEGER NOT NULL REFERENCES shan_rooms(id),
  banker_user_id INTEGER REFERENCES users(id), banker_is_bot INTEGER NOT NULL CHECK(banker_is_bot IN (0,1)),
  initial_bankroll INTEGER NOT NULL CHECK(initial_bankroll >= 50), remaining_bankroll INTEGER NOT NULL CHECK(remaining_bankroll >= 0),
  hands_played INTEGER NOT NULL DEFAULT 0 CHECK(hands_played BETWEEN 0 AND 5), commission INTEGER NOT NULL DEFAULT 0 CHECK(commission >= 0),
  status TEXT NOT NULL CHECK(status IN ('active','finished')), rules_accepted_at TEXT, disconnected_at_ms INTEGER,
  banker_taken_over INTEGER NOT NULL DEFAULT 0 CHECK(banker_taken_over IN (0,1)), forfeited_bankroll INTEGER NOT NULL DEFAULT 0 CHECK(forfeited_bankroll >= 0),
  created_at TEXT NOT NULL DEFAULT (datetime('now')), finished_at TEXT,
  CHECK((banker_is_bot = 1 AND banker_user_id IS NULL) OR (banker_is_bot = 0 AND banker_user_id IS NOT NULL))
);
INSERT INTO shan_banker_turns_new SELECT * FROM shan_banker_turns;
DROP TABLE shan_banker_turns;
ALTER TABLE shan_banker_turns_new RENAME TO shan_banker_turns;
CREATE UNIQUE INDEX shan_one_active_turn ON shan_banker_turns(room_id) WHERE status = 'active';
UPDATE settings SET value = 35 WHERE key = 'schema_version';
COMMIT;
PRAGMA foreign_keys = ON;
