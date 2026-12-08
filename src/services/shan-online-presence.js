import { all, one } from '../db.js';
import { config } from '../config.js';

export const onlineGameRequested = () => process.env.SHAN_ONLINE_GAME === '1';

export async function renewShanPresence(client, sessionId, userId, expiresAt) {
  await client.execute({ sql: `INSERT INTO shan_presence_sessions(session_id, user_id, expires_at_ms) VALUES (?, ?, ?)
    ON CONFLICT(session_id) DO UPDATE SET user_id = excluded.user_id, expires_at_ms = excluded.expires_at_ms`,
    args: [sessionId, userId, expiresAt] });
}

export async function sharedShanOnlineIds(client, now = Date.now()) {
  return (await all(client, `SELECT DISTINCT p.user_id FROM shan_presence_sessions p JOIN users u ON u.id = p.user_id
    WHERE p.expires_at_ms > ? AND u.status = 'active'`, [now])).map((row) => row.user_id);
}

export async function gameRoomOnlineIds(client, now = Date.now()) {
  return (await all(client, `SELECT DISTINCT p.user_id FROM shan_presence_sessions p JOIN users u ON u.id = p.user_id
    WHERE p.session_id LIKE 'game-room:%' AND p.expires_at_ms > ? AND u.status = 'active'`, [now])).map((row) => row.user_id);
}

export async function hasSharedShanRoomPresence(client, userId, roomId, now) {
  return Boolean(await one(client, `SELECT p.session_id FROM shan_presence_sessions p JOIN users u ON u.id = p.user_id
    WHERE p.session_id = ? AND p.user_id = ? AND p.expires_at_ms > ? AND u.status = 'active' LIMIT 1`, [`room:${roomId}:${userId}`, userId, now]));
}

export async function localShanRoomPresenceEnabled(client) {
  if (process.env.SHAN_LOCAL_GAME !== '1' || process.env.NODE_ENV === 'production' || !config.dbUrl.startsWith('file:')) return false;
  const row = await one(client, "SELECT value FROM settings WHERE key = 'schema_version'");
  return Number(row?.value) >= 33;
}
