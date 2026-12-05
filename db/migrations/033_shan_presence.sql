-- Shared presence leases let multiple server instances agree who is online.
CREATE TABLE IF NOT EXISTS shan_presence_sessions (
  session_id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at_ms INTEGER NOT NULL CHECK (expires_at_ms >= 0)
);
CREATE INDEX IF NOT EXISTS idx_shan_presence_expiry ON shan_presence_sessions(expires_at_ms, user_id);
UPDATE settings SET value = '33', updated_at = datetime('now') WHERE key = 'schema_version';
