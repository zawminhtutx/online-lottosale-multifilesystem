-- Russian now has one settlement rule: every player is compared with every other player.
-- Normalize rooms so returning to an old room cannot restore the removed dealer mode. Keep the
-- mode copied onto already dealt games unchanged so an in-progress hand can finish consistently.
UPDATE russian_rooms SET mode = 'all_pairs' WHERE mode <> 'all_pairs';

UPDATE settings
SET value = json_remove(value, '$.mode', '$.lock_after_seconds'), updated_at = datetime('now')
WHERE key = 'russian_settings' AND json_valid(value);

UPDATE settings SET value = '46', updated_at = datetime('now') WHERE key = 'schema_version';
