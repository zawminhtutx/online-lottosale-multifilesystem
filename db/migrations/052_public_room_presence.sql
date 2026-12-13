-- Lobby presence for public ပိုကာ / ရာရှင် / ဘစ်ဂျူး seats (Boogyi already has 050).
-- Renewed on table poll; waiting humans without a heartbeat are pruned.

CREATE TABLE IF NOT EXISTS myanmar_rummy_room_presence (
  room_id INTEGER NOT NULL REFERENCES myanmar_rummy_rooms(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  last_seen_ms INTEGER NOT NULL,
  PRIMARY KEY (room_id, user_id)
);
CREATE INDEX IF NOT EXISTS myanmar_rummy_room_presence_seen ON myanmar_rummy_room_presence(last_seen_ms);

CREATE TABLE IF NOT EXISTS russian_room_presence (
  room_id INTEGER NOT NULL REFERENCES russian_rooms(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  last_seen_ms INTEGER NOT NULL,
  PRIMARY KEY (room_id, user_id)
);
CREATE INDEX IF NOT EXISTS russian_room_presence_seen ON russian_room_presence(last_seen_ms);

CREATE TABLE IF NOT EXISTS big2_room_presence (
  room_id INTEGER NOT NULL REFERENCES big2_rooms(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  last_seen_ms INTEGER NOT NULL,
  PRIMARY KEY (room_id, user_id)
);
CREATE INDEX IF NOT EXISTS big2_room_presence_seen ON big2_room_presence(last_seen_ms);

UPDATE settings SET value = '52', updated_at = datetime('now') WHERE key = 'schema_version';
