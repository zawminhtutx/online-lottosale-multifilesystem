-- Lobby presence for ဘူကြီး public seats: renewed on table poll, pruned when stale.
CREATE TABLE IF NOT EXISTS boogyi_room_presence (
  room_id INTEGER NOT NULL REFERENCES boogyi_rooms(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  last_seen_ms INTEGER NOT NULL,
  PRIMARY KEY (room_id, user_id)
);
CREATE INDEX IF NOT EXISTS boogyi_presence_seen ON boogyi_room_presence(last_seen_ms);

UPDATE settings SET value = '50', updated_at = datetime('now') WHERE key = 'schema_version';
