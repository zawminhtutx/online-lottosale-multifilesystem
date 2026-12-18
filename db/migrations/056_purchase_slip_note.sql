-- 055 moved purchases into tickets but left the admin's free-text note behind: every client still
-- sends one with a Buy slip, so the slip itself carries it now.
ALTER TABLE tickets ADD COLUMN note TEXT;

-- Put the notes of the lay-off rows 055 turned into B slips back on those slips.  The join
-- repeats 055's own slip_no expression, so it matches exactly the rows that migration created.
UPDATE tickets SET note = (
  SELECT p.note FROM term_purchases p
  JOIN users u ON u.id = COALESCE(p.dealer_id, p.created_by, (SELECT id FROM users ORDER BY id LIMIT 1))
  WHERE p.term_id = tickets.term_id
    AND tickets.slip_no = 'B-' || u.username || '-' || printf('%04d', p.id)
)
WHERE kind = 'purchase';

UPDATE settings SET value = '56', updated_at = datetime('now') WHERE key = 'schema_version';
