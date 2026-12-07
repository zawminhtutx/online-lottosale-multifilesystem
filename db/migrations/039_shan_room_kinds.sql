-- Rooms come in two kinds, and the public ones in two types.
--
-- A room a player opens is **private**: it is theirs, the hours are charged to them, and the only
-- way in is an invitation they send (src/routes/shan-rooms.js).
--
-- A room the admin opens is **public**: anybody may walk in, with no invitation and no rent, and it
-- carries a type —
--   normal: the admin fixes what every banker puts up (banker_bankroll), so the minimum bet and the
--           size of the game are the same for whoever takes the chair, the house bot included;
--   vip:    whoever takes the chair names their own bankroll, as every room did before this.
--
-- Existing rooms stay private and vip, which is what they were; the one auto-opened public room
-- (settings.shan_online_public_room / shan_local_public_room) is marked public where it exists.
ALTER TABLE shan_rooms ADD COLUMN kind TEXT NOT NULL DEFAULT 'private';
ALTER TABLE shan_rooms ADD COLUMN room_type TEXT NOT NULL DEFAULT 'vip';
ALTER TABLE shan_rooms ADD COLUMN banker_bankroll INTEGER;

UPDATE shan_rooms SET kind = 'public' WHERE CAST(id AS TEXT) IN
  (SELECT value FROM settings WHERE key IN ('shan_online_public_room', 'shan_local_public_room'));

CREATE INDEX IF NOT EXISTS shan_rooms_public ON shan_rooms(kind, status);

UPDATE settings SET value = 39 WHERE key = 'schema_version';
