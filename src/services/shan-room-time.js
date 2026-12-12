import { all, one } from '../db.js';
import { badRequest } from '../errors.js';
import { applyGamePoints } from './game-points.js';
import { finishHumanBanker, finishTestBotBanker } from './shan-banker.js';

// A room is rented by the hour. Whoever opens one pays game points for the time up front, every
// player at the table sees the time left, and the room closes itself when the hour is up — at a
// safe moment, never in the middle of a settled-but-unpaid hand.
//
// New private rooms have an expiry even when the hourly price is zero. Existing rooms without an
// expiry retain their previous lifetime.

const DEFAULT_MAX_HOURS = 6;
const HOUR_MS = 60 * 60 * 1000;

// SQLite writes datetime('now') as UTC 'YYYY-MM-DD HH:MM:SS'; expiry is compared as that same text,
// so a caller can hand in its own clock (the tests do) and get the same answer the database would.
export const sqliteUtc = (at = new Date()) => new Date(at).toISOString().slice(0, 19).replace('T', ' ');

const settingNumber = async (tx, key, fallback) => {
  const row = await one(tx, 'SELECT value FROM settings WHERE key = ?', [key]);
  const value = Number(row?.value);
  return Number.isSafeInteger(value) && value >= 0 ? value : fallback;
};

// Points per hour. Zero makes the selected duration free.
export const roomHourPrice = (tx) => settingNumber(tx, 'shan_room_hour_price', 0);
export const roomMaxHours = async (tx) => {
  const hours = await settingNumber(tx, 'shan_room_max_hours', DEFAULT_MAX_HOURS);
  return Math.min(Math.max(hours || DEFAULT_MAX_HOURS, 1), 24);
};
export async function roomRentTerms(tx) {
  const [price, maxHours] = await Promise.all([roomHourPrice(tx), roomMaxHours(tx)]);
  return {
    hour_price: price,
    max_hours: maxHours,
    // The hours a player may buy, with what each costs: the dashboard and the app both show this.
    options: Array.from({ length: maxHours }, (_, index) => ({ hours: index + 1, points: price * (index + 1) })),
  };
}

// Charges the creator and sets the expiry. A zero price still has a selected duration.
export async function chargeRoomTime(tx, { userId, roomId, hours, now = new Date() }) {
  const price = await roomHourPrice(tx);
  const maxHours = await roomMaxHours(tx);
  if (!Number.isSafeInteger(hours) || hours < 1 || hours > maxHours) throw badRequest(`Room time must be between 1 and ${maxHours} hours`);
  const points = price * hours;
  if (!Number.isSafeInteger(points)) throw badRequest('Room price is too large');
  if (points) await applyGamePoints(tx, userId, -points, 'room', { note: `Shan room ${roomId}: ${hours} hour(s)` });
  const expiresAt = sqliteUtc(new Date(new Date(now).getTime() + hours * HOUR_MS));
  await tx.execute({ sql: 'UPDATE shan_rooms SET expires_at = ?, paid_hours = ?, paid_points = ? WHERE id = ?',
    args: [expiresAt, hours, points, roomId] });
  return { points, hours, expiresAt };
}

// The expiry the player saw is a concurrency token: two players responding to the same warning
// cannot both be charged for the same renewal. All writes happen in the caller's transaction.
export async function renewShanRoomTime(tx, { userId, roomId, hours, expectedExpiresAt, expectedPrice, now = new Date() }) {
  const room = await one(tx, `SELECT r.expires_at FROM shan_rooms r JOIN shan_room_members m ON m.room_id=r.id
    WHERE r.id=? AND r.kind='private' AND r.status='open' AND m.user_id=?
      AND NOT EXISTS (SELECT 1 FROM settings s WHERE s.key IN ('shan_online_public_room','shan_local_public_room')
        AND s.value=CAST(r.id AS TEXT))`, [roomId, userId]);
  if (!room || !room.expires_at) throw badRequest('သက်တမ်းတိုးနိုင်သော private room မဟုတ်ပါ');
  if (room.expires_at !== expectedExpiresAt) throw badRequest('အခန်းကို ဆက်ယူပြီးဖြစ်သည် — အချိန်အသစ်ကို ပြန်စစ်ပါ');
  const price = await roomHourPrice(tx);
  if (price !== expectedPrice) throw badRequest('အခန်းခ ပြောင်းလဲသွားသည် — ပြန်စစ်ပါ');
  const maxHours = await roomMaxHours(tx);
  if (!Number.isSafeInteger(hours) || hours < 1 || hours > maxHours) throw badRequest('အခန်းအချိန် မမှန်ပါ');
  const points = price * hours;
  if (!Number.isSafeInteger(points)) throw badRequest('အခန်းခ များလွန်းပါသည်');
  const oldMs = Date.parse(`${room.expires_at.replace(' ', 'T')}Z`);
  if (!Number.isFinite(oldMs) || oldMs <= new Date(now).getTime()) throw badRequest('အခန်းသက်တမ်း ကုန်သွားပါပြီ');
  const expiresAt = sqliteUtc(oldMs + hours * HOUR_MS);
  const updated = await one(tx, `UPDATE shan_rooms SET expires_at=?, paid_hours=COALESCE(paid_hours,0)+?,
    paid_points=COALESCE(paid_points,0)+? WHERE id=? AND status='open' AND expires_at=? RETURNING id`,
  [expiresAt, hours, points, roomId, expectedExpiresAt]);
  if (!updated) throw badRequest('အခန်းကို ဆက်ယူပြီးဖြစ်သည်');
  if (points) await applyGamePoints(tx, userId, -points, 'room', { note: `Shan room ${roomId}: renewal ${hours} hour(s)` });
  return { expires_at: expiresAt, hours, points };
}

// Milliseconds left on the clock, for the table's timer. Null when the room never expires.
export function roomTimeLeftMs(expiresAt, nowMs = Date.now()) {
  if (!expiresAt) return null;
  const ends = Date.parse(`${String(expiresAt).replace(' ', 'T')}Z`);
  if (!Number.isFinite(ends)) return null;
  return Math.max(0, ends - nowMs);
}

// Rooms whose time is up and that can be closed without leaving money in the air: no hand still in
// play, no bet still held. A room with a hand running keeps going until that hand is settled, so
// nobody loses a stake to the clock.
export async function closeExpiredShanRooms(client, now = new Date(), { withTransaction }) {
  const stamp = sqliteUtc(now);
  const rooms = await all(client, `SELECT r.id FROM shan_rooms r
    WHERE r.status = 'open' AND r.expires_at IS NOT NULL AND r.expires_at <= ?
      AND NOT EXISTS (SELECT 1 FROM shan_banker_turns t JOIN shan_hands h ON h.turn_id = t.id
        WHERE t.room_id = r.id AND h.status <> 'settled')
      AND NOT EXISTS (SELECT 1 FROM shan_bets b JOIN shan_hands h ON h.id = b.hand_id
        JOIN shan_banker_turns t ON t.id = h.turn_id WHERE t.room_id = r.id AND b.status = 'held')
      AND r.id NOT IN (SELECT CAST(value AS INTEGER) FROM settings
        WHERE key IN ('shan_online_public_room', 'shan_local_public_room'))`, [stamp]);
  const closed = [];
  for (const room of rooms) {
    await withTransaction(async (tx) => {
      const open = await one(tx, "SELECT id, expires_at FROM shan_rooms WHERE id = ? AND status = 'open'", [room.id]);
      if (!open || !open.expires_at || open.expires_at > stamp) return;
      // The banker's turn ends first so the bankroll goes back to whoever put it up.
      const turn = await one(tx, "SELECT id, banker_is_bot FROM shan_banker_turns WHERE room_id = ? AND status = 'active'", [room.id]);
      await tx.execute({ sql: 'DELETE FROM shan_room_members WHERE room_id = ?', args: [room.id] });
      if (turn) {
        if (turn.banker_is_bot) await finishTestBotBanker(tx, turn.id, { emptyRoom: true });
        else await finishHumanBanker(tx, turn.id, { force: true });
      }
      await tx.execute({ sql: "UPDATE shan_rooms SET status = 'closed' WHERE id = ?", args: [room.id] });
      await tx.execute({ sql: "UPDATE shan_invites SET status = 'cancelled' WHERE room_id = ? AND status = 'pending'", args: [room.id] });
      closed.push(room.id);
    });
  }
  return closed;
}
