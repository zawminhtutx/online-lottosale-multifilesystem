import { one } from '../db.js';

// Table poll renews this window; the clock evicts waiting humans after it expires.
export const BOOGYI_PRESENCE_TTL_MS = 15_000;

export async function renewBoogyiPresence(tx, roomId, userId, now = Date.now()) {
  await tx.execute({
    sql: `INSERT INTO boogyi_room_presence(room_id, user_id, last_seen_ms) VALUES (?, ?, ?)
      ON CONFLICT(room_id, user_id) DO UPDATE SET last_seen_ms = excluded.last_seen_ms`,
    args: [roomId, userId, now],
  });
}

export async function clearBoogyiPresence(tx, roomId, userId) {
  await tx.execute({
    sql: 'DELETE FROM boogyi_room_presence WHERE room_id = ? AND user_id = ?',
    args: [roomId, userId],
  });
}

export async function hasBoogyiPresence(tx, roomId, userId, now = Date.now(), ttlMs = BOOGYI_PRESENCE_TTL_MS) {
  return Boolean(await one(tx,
    `SELECT 1 AS ok FROM boogyi_room_presence WHERE room_id = ? AND user_id = ? AND last_seen_ms > ?`,
    [roomId, userId, now - ttlMs]));
}
