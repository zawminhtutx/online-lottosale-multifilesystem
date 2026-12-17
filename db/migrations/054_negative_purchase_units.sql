-- Purchases are ledger offsets, so store them as negative units. SQLite cannot change a CHECK
-- constraint in place; rebuild the small purchase table and convert older positive rows.
CREATE TABLE term_purchases_new (
  id           INTEGER PRIMARY KEY,
  term_id      INTEGER NOT NULL REFERENCES terms(id) ON DELETE CASCADE,
  bet_type_id  INTEGER NOT NULL REFERENCES bet_types(id),
  number       TEXT NOT NULL,
  units        INTEGER NOT NULL CHECK (units < 0),
  multiplier   INTEGER NOT NULL DEFAULT 0,
  note         TEXT,
  created_by   INTEGER REFERENCES users(id),
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  dealer_id    INTEGER REFERENCES users(id)
);
INSERT INTO term_purchases_new (id, term_id, bet_type_id, number, units, multiplier, note, created_by, created_at, dealer_id)
SELECT id, term_id, bet_type_id, number, -ABS(units), multiplier, note, created_by, created_at, dealer_id
FROM term_purchases;
DROP TABLE term_purchases;
ALTER TABLE term_purchases_new RENAME TO term_purchases;
CREATE INDEX idx_term_purchases_number ON term_purchases(term_id, bet_type_id, number);
UPDATE settings SET value = '54', updated_at = datetime('now') WHERE key = 'schema_version';
