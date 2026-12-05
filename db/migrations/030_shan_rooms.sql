CREATE TABLE IF NOT EXISTS shan_rooms (
  id INTEGER PRIMARY KEY,
  owner_id INTEGER NOT NULL REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'closed')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS shan_room_members (
  room_id INTEGER NOT NULL REFERENCES shan_rooms(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  joined_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY(room_id, user_id)
);
CREATE TABLE IF NOT EXISTS shan_invites (
  id INTEGER PRIMARY KEY,
  room_id INTEGER NOT NULL REFERENCES shan_rooms(id),
  inviter_id INTEGER NOT NULL REFERENCES users(id),
  invitee_id INTEGER NOT NULL REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'accepted', 'declined', 'cancelled')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK(inviter_id <> invitee_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS shan_invite_pending ON shan_invites(room_id, invitee_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS shan_invites_inbox ON shan_invites(invitee_id, status);
UPDATE settings SET value = 30 WHERE key = 'schema_version';
