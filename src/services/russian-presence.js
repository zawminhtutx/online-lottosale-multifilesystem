import { one } from '../db.js';

export const RUSSIAN_PRESENCE_TTL_MS = 15_000;

export async function renewRussianPresence(tx, roomId, userId, now = Date.now()) {
  await tx.execute({
    sql: `INSERT INTO russian_room_presence(room_id, user_id, last_seen_ms) VALUES (?, ?, ?)
      ON CONFLICT(room_id, user_id) DO UPDATE SET last_seen_ms = excluded.last_seen_ms`,
    args: [roomId, userId, now],
  });
}

export async function clearRussianPresence(tx, roomId, userId) {
  await tx.execute({
    sql: 'DELETE FROM russian_room_presence WHERE room_id = ? AND user_id = ?',
    args: [roomId, userId],
  });
}

export async function hasRussianPresence(tx, roomId, userId, now = Date.now(), ttlMs = RUSSIAN_PRESENCE_TTL_MS) {
  return Boolean(await one(tx,
    `SELECT 1 AS ok FROM russian_room_presence WHERE room_id = ? AND user_id = ? AND last_seen_ms > ?`,
    [roomId, userId, now - ttlMs]));
}
