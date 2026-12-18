-- Purchases are real slips too.  They use a B-... number and negative ticket-item units, so the
-- same wallet, result correction and slip screens handle both sides of a number.
ALTER TABLE tickets ADD COLUMN kind TEXT NOT NULL DEFAULT 'sale' CHECK (kind IN ('sale', 'purchase'));
CREATE INDEX idx_tickets_kind ON tickets(kind, term_id);

-- SQLite cannot alter a CHECK constraint. Keep item ids unchanged so existing win_numbers rows
-- remain attached to the same lines, while allowing negative (but never zero) Buy units.
DROP VIEW IF EXISTS v_winnings;
DROP VIEW IF EXISTS v_number_totals;
CREATE TABLE ticket_items_new (
  id           INTEGER PRIMARY KEY,
  ticket_id    INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  term_id      INTEGER NOT NULL REFERENCES terms(id),
  bet_type_id  INTEGER NOT NULL REFERENCES bet_types(id),
  number       TEXT NOT NULL,
  units        INTEGER NOT NULL CHECK (units <> 0),
  amount       INTEGER NOT NULL,
  discount     REAL NOT NULL DEFAULT 0,
  group_id     INTEGER REFERENCES ticket_groups(id),
  serial       INTEGER,
  is_winner    INTEGER NOT NULL DEFAULT 0,
  multiplier   INTEGER,
  twod_multiplier INTEGER,
  win_amount   INTEGER NOT NULL DEFAULT 0
);
INSERT INTO ticket_items_new SELECT * FROM ticket_items;
DROP TABLE ticket_items;
ALTER TABLE ticket_items_new RENAME TO ticket_items;
CREATE INDEX idx_items_ticket ON ticket_items(ticket_id);
CREATE INDEX idx_items_number ON ticket_items(term_id, bet_type_id, number);
CREATE VIEW v_winnings AS
SELECT t.user_id, t.agent_id, t.created_at, t.slip_no, ti.bet_type_id, ti.number, ti.units,
       ti.units * tm.unit_price * wn.multiplier AS prize, t.term_id
FROM win_numbers wn
JOIN ticket_items ti ON ti.id = wn.ticket_item_id
JOIN tickets t       ON t.id = ti.ticket_id
JOIN terms tm        ON tm.id = wn.term_id
WHERE t.status <> 'cancelled';
CREATE VIEW v_number_totals AS
SELECT ti.term_id, ti.bet_type_id, ti.number,
       SUM(ti.units) AS units, SUM(ti.amount) AS amount
FROM ticket_items ti
JOIN tickets t ON t.id = ti.ticket_id
WHERE t.status <> 'cancelled'
GROUP BY ti.term_id, ti.bet_type_id, ti.number;

-- Preserve earlier lay-off records by turning every old line into a B slip.  New writes no
-- longer use term_purchases; retaining it makes this migration safe for older backups.
INSERT INTO tickets (term_id, slip_no, kind, user_id, agent_id, gross_amount, discount_amount, net_amount, created_by, created_at)
SELECT p.term_id,
       'B-' || COALESCE(u.username, 'legacy') || '-' || printf('%04d', p.id),
       'purchase',
       COALESCE(p.dealer_id, p.created_by, (SELECT id FROM users ORDER BY id LIMIT 1)),
       u.parent_id,
       p.units * tm.unit_price, 0, p.units * tm.unit_price,
       COALESCE(p.created_by, p.dealer_id, (SELECT id FROM users ORDER BY id LIMIT 1)), p.created_at
FROM term_purchases p
JOIN terms tm ON tm.id = p.term_id
LEFT JOIN users u ON u.id = COALESCE(p.dealer_id, p.created_by);

INSERT INTO ticket_items (ticket_id, term_id, bet_type_id, number, units, amount, discount, serial, multiplier)
SELECT t.id, p.term_id, p.bet_type_id, p.number, p.units, p.units * tm.unit_price, 0, 1, p.multiplier
FROM term_purchases p
JOIN terms tm ON tm.id = p.term_id
JOIN users u ON u.id = COALESCE(p.dealer_id, p.created_by, (SELECT id FROM users ORDER BY id LIMIT 1))
JOIN tickets t ON t.term_id = p.term_id AND t.kind = 'purchase'
  AND t.slip_no = 'B-' || u.username || '-' || printf('%04d', p.id);

UPDATE settings SET value = '55', updated_at = datetime('now') WHERE key = 'schema_version';
