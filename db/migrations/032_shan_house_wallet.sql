-- Separate house funds from user balances. Every change has an audit record.
CREATE TABLE IF NOT EXISTS shan_house_wallet (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  balance INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0 AND balance <= 9007199254740991)
);
INSERT OR IGNORE INTO shan_house_wallet(id, balance) VALUES (1, 0);
INSERT OR IGNORE INTO settings(key, value) VALUES ('shan_house_ledger_enabled', '1');

CREATE TABLE IF NOT EXISTS shan_house_transactions (
  id INTEGER PRIMARY KEY,
  request_id TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL CHECK (type IN ('deposit', 'withdraw', 'bankroll_hold', 'bankroll_return', 'fee')),
  amount INTEGER NOT NULL CHECK (amount <> 0),
  balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
  actor_id INTEGER REFERENCES users(id),
  turn_id INTEGER REFERENCES shan_banker_turns(id),
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
UPDATE settings SET value = '32', updated_at = datetime('now') WHERE key = 'schema_version';
