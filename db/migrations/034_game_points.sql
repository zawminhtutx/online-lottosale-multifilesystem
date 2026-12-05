-- Never change units while an old-currency banker turn or held bet exists.
BEGIN IMMEDIATE;
CREATE TEMP TABLE game_points_migration_guard (n INTEGER NOT NULL CHECK(n = 0));
INSERT INTO game_points_migration_guard SELECT COUNT(*) FROM shan_banker_turns WHERE status = 'active';
INSERT INTO game_points_migration_guard SELECT COUNT(*) FROM shan_bets WHERE status = 'held';
-- The previous house wallet used the old unit; it must be reconciled and
-- emptied before an administrator funds the new point-denominated house wallet.
INSERT INTO game_points_migration_guard SELECT balance FROM shan_house_wallet WHERE id = 1;
DROP TABLE game_points_migration_guard;
CREATE TABLE IF NOT EXISTS game_point_wallets (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  balance INTEGER NOT NULL DEFAULT 0 CHECK(balance >= 0 AND balance <= 9007199254740991),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS game_point_transactions (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  delta INTEGER NOT NULL,
  balance_after INTEGER NOT NULL CHECK(balance_after >= 0),
  type TEXT NOT NULL,
  request_id TEXT,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(user_id, request_id)
);
CREATE INDEX IF NOT EXISTS game_point_history ON game_point_transactions(user_id, id DESC);
INSERT INTO settings(key, value) VALUES ('game_points_enabled', '1') ON CONFLICT(key) DO UPDATE SET value = '1';
UPDATE settings SET value = 34 WHERE key = 'schema_version';
COMMIT;
