import { one } from '../db.js';
import { badRequest } from '../errors.js';

// Reconcile only at a completed-hand boundary. A bot banker keeps its turn
// until all five hands finish or its bankroll is exhausted.
export function reconcileBot({ humanCount, botPresent, bankerIsBot, bankerHandsPlayed, bankerBankroll }) {
  if (!Number.isSafeInteger(humanCount) || humanCount < 0 || !Number.isSafeInteger(bankerHandsPlayed) || bankerHandsPlayed < 0 || !Number.isSafeInteger(bankerBankroll) || bankerBankroll < 0) {
    throw new RangeError('Invalid room state');
  }
  if (humanCount === 0) return { botPresent: false, closeRoom: true };
  if (humanCount < 3) return { botPresent: true, closeRoom: false };
  if (botPresent && bankerIsBot && bankerHandsPlayed < 5 && bankerBankroll > 0) {
    return { botPresent: true, closeRoom: false };
  }
  return { botPresent: false, closeRoom: false };
}

export function bankerTurnFinished(handsPlayed, bankroll) {
  if (!Number.isSafeInteger(handsPlayed) || handsPlayed < 0 || !Number.isSafeInteger(bankroll) || bankroll < 0) throw new RangeError('Invalid banker state');
  return handsPlayed >= 5 || bankroll === 0;
}

// Persist disconnectedAt in the eventual game state; replacing the banker is
// a one-time transaction after the deadline, not an in-memory timer alone.
export function disconnectedBankerDeadline(disconnectedAt, now) {
  if (!Number.isSafeInteger(disconnectedAt) || !Number.isSafeInteger(now) || disconnectedAt < 0 || now < disconnectedAt) throw new RangeError('Invalid disconnect time');
  const remainingMs = Math.max(0, 15000 - (now - disconnectedAt));
  return { remainingMs, replaceBanker: remainingMs === 0 };
}

// A normal room's fixed bankroll, or null when whoever banks names their own (a VIP room, or a
// player's own private room). Every path that opens a banker's turn asks this, so one room means
// one size of game — the admin's figure for a normal room, the banker's own otherwise
// (db/migrations/039, services/shan-public-rooms.js).
export async function roomBankerBankroll(tx, roomId) {
  const room = await one(tx, 'SELECT room_type, banker_bankroll FROM shan_rooms WHERE id = ?', [roomId]);
  if (!room || !await isPublicShanRoom(tx, roomId)) return null;
  const bankroll = Number(room.banker_bankroll);
  if (Number.isSafeInteger(bankroll) && bankroll >= 50) return bankroll;
  const setting = await one(tx, "SELECT value FROM settings WHERE key = 'shan_bot_settings'");
  const fallback = setting ? JSON.parse(setting.value).bankroll : 50;
  if (!Number.isSafeInteger(fallback) || fallback < 50 || fallback > 1000000000) throw badRequest('Invalid public room bankroll setting');
  return fallback;
}

// Is this room the house's, rather than a player's own? Public either way a room can be: the admin
// opened it (kind, db/migrations/039) or it is the one the game opens by itself when the first
// player walks in, which the setting names.
//
// It decides where the house bot plays. A room a player opened is theirs to run: no bot takes the
// chair in it as banker and none sits down opposite, and it is never closed for standing empty —
// the player paid for the hours and may be waiting for the friend they asked.
export async function isPublicShanRoom(tx, roomId) {
  return Boolean(await one(tx, `SELECT 1 AS public FROM shan_rooms r WHERE r.id = ? AND (r.kind = 'public'
    OR EXISTS (SELECT 1 FROM settings s WHERE s.key IN ('shan_local_public_room', 'shan_online_public_room')
      AND s.value = CAST(r.id AS TEXT)))`, [roomId]));
}

// Does the house bot bank every game in this room? The admin's choice for the room, made when they
// opened it (db/migrations/041). A room a player opened has no bot in it at all, so the answer
// there is always no, whatever the column says.
export async function roomBanksByBotOnly(tx, roomId) {
  const room = await one(tx, "SELECT banker_mode, kind FROM shan_rooms WHERE id = ?", [roomId]);
  return Boolean(room) && room.banker_mode === 'bot_only' && await isPublicShanRoom(tx, roomId);
}

// A table seats six. They can be six players, or five with the house bot taking a seat beside them
// — the bot player is a member like any other, so counting the member rows covers both. A bot
// *banker* deals and holds no seat, so it never costs anyone a place.
export const ROOM_SEATS = 6;

// Refuses a seat at a full table. Somebody already seated is never turned away, so joining twice is
// still the same seat. Call it inside the write transaction that seats them.
export async function requireRoomSeat(tx, roomId, userId) {
  if (await one(tx, 'SELECT user_id FROM shan_room_members WHERE room_id = ? AND user_id = ?', [roomId, userId])) return;
  const taken = await one(tx, 'SELECT COUNT(*) AS n FROM shan_room_members WHERE room_id = ?', [roomId]);
  if (Number(taken.n) >= ROOM_SEATS) throw badRequest(`ကစားခန်း ပြည့်နေပါသည် — အများဆုံး ${ROOM_SEATS} ဦး ထိုင်နိုင်သည်`);
}

