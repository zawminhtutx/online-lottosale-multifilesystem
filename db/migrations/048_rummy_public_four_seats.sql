-- Existing rounds keep their own player order; new rounds can fill the fourth seat.
UPDATE myanmar_rummy_rooms SET seats=4 WHERE kind='public' AND seats=3;
UPDATE settings SET value='48', updated_at=datetime('now') WHERE key='schema_version';
