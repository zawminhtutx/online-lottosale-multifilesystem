-- Rooms are rented by the hour: the player who opens one pays game points for the time, and the
-- room closes itself when that time runs out. A room with no expiry (the public room, and rooms
-- opened while the price is zero) keeps the old behaviour and never expires.
BEGIN IMMEDIATE;
ALTER TABLE shan_rooms ADD COLUMN expires_at TEXT;      -- UTC 'YYYY-MM-DD HH:MM:SS'; NULL never expires
ALTER TABLE shan_rooms ADD COLUMN paid_hours INTEGER;   -- hours bought when the room was opened
ALTER TABLE shan_rooms ADD COLUMN paid_points INTEGER;  -- points charged for them
-- The admin's price list: points per hour (0 = rooms are free), and how many hours may be bought at
-- once. Cashing points back out to the lottery wallet keeps a percentage.
INSERT INTO settings(key, value) VALUES ('shan_room_hour_price', '0') ON CONFLICT(key) DO NOTHING;
INSERT INTO settings(key, value) VALUES ('shan_room_max_hours', '6') ON CONFLICT(key) DO NOTHING;
INSERT INTO settings(key, value) VALUES ('game_point_cashout_fee_percent', '5') ON CONFLICT(key) DO NOTHING;
UPDATE settings SET value = 38 WHERE key = 'schema_version';
COMMIT;
