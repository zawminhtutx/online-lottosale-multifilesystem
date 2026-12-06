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

