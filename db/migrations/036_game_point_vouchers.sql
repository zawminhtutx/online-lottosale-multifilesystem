-- Game point vouchers: prepaid cards the admin prints (code + QR) and sells.
-- Redeeming one credits the buyer's game point wallet; the row is the audit trail
-- of who created it, who redeemed it and when, so a sold card can be traced.
BEGIN IMMEDIATE;
CREATE TABLE IF NOT EXISTS game_point_vouchers (
  id          INTEGER PRIMARY KEY,
  code        TEXT NOT NULL UNIQUE,
  points      INTEGER NOT NULL CHECK(points > 0 AND points <= 9007199254740991),
  price       INTEGER CHECK(price IS NULL OR price >= 0),  -- what the card is sold for, in Ks
  batch       TEXT,                                        -- printing batch label
  note        TEXT,
  status      TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'redeemed', 'void')),
  created_by  INTEGER NOT NULL REFERENCES users(id),
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at  TEXT,                                        -- date only (YYYY-MM-DD); NULL never expires
  redeemed_by INTEGER REFERENCES users(id),
  redeemed_at TEXT,
  voided_by   INTEGER REFERENCES users(id),
  voided_at   TEXT,
  CHECK((status = 'redeemed') = (redeemed_by IS NOT NULL)),
  CHECK((status = 'void') = (voided_by IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS game_point_voucher_list ON game_point_vouchers(status, id DESC);
CREATE INDEX IF NOT EXISTS game_point_voucher_batch ON game_point_vouchers(batch, id DESC);
UPDATE settings SET value = 36 WHERE key = 'schema_version';
COMMIT;
