import { all, one } from '../db.js';
import { badRequest, notFound } from '../errors.js';
import { applyGamePoints, gamePointBalance } from './game-points.js';
import { requiredBetReserve } from './shan-settlement.js';
import { turnMinimumBetPercent } from './shan-bet-policy.js';

// Must be called inside a write transaction. Not exposed as an API until the
// round settlement and recovery paths are complete.
export async function holdBet(tx, { handId, userId, stake, requestId }) {
  if (!Number.isSafeInteger(handId) || handId <= 0 || !Number.isSafeInteger(userId) || userId <= 0 ||
      !Number.isSafeInteger(stake) || stake <= 0 || typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{16,80}$/.test(requestId)) {
    throw badRequest('Invalid bet');
  }
  const prior = await one(tx, 'SELECT id, hand_id, stake, reserved, status FROM shan_bets WHERE user_id = ? AND request_id = ?', [userId, requestId]);
  if (prior) {
    if (prior.hand_id !== handId || prior.stake !== stake) throw badRequest('Request ID already used');
    return { ...prior, replay: true };
  }
  const hand = await one(tx, `SELECT h.id, h.status, t.id AS turn_id, t.initial_bankroll, t.remaining_bankroll, t.banker_user_id, t.room_id, m.wait_for_hand_id
    FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id
    JOIN shan_rooms r ON r.id = t.room_id
    JOIN shan_room_members m ON m.room_id = r.id AND m.user_id = ?
    WHERE h.id = ? AND t.status = 'active' AND r.status = 'open'`, [userId, handId]);
  if (!hand) throw notFound('Hand not found');
  if (hand.wait_for_hand_id === handId) throw badRequest('You can play from the next hand');
  if (hand.status !== 'betting') throw badRequest('Betting is closed');
  if (hand.banker_user_id === userId) throw badRequest('Banker cannot bet');
  if (await one(tx, 'SELECT id FROM shan_bets WHERE hand_id = ? AND user_id = ?', [handId, userId])) throw badRequest('Bet already placed');
  // Reserve three cards for the banker and each player before holding money.
  // Otherwise a full deck could leave accepted bets impossible to deal.
  const players = await one(tx, `SELECT COUNT(*) AS n FROM shan_bets WHERE hand_id = ? AND status = 'held'`, [handId]);
  if ((Number(players.n) + 2) * 3 > 52) throw badRequest('Hand is full');
  const user = await one(tx, `SELECT balance FROM users WHERE id = ? AND role IN ('user', 'agent', 'master') AND status = 'active'`, [userId]);
  if (!user) throw notFound('User not found');
  let reserved;
  try { reserved = requiredBetReserve(stake, await gamePointBalance(tx, userId), hand.initial_bankroll, await turnMinimumBetPercent(tx, hand.turn_id)); }
  catch (error) { if (error instanceof RangeError) throw badRequest(error.message); throw error; }
  // All accepted bets must be payable even if every player wins at the
  // highest multiplier. Use exact integers and check in the same transaction
  // as the hold so concurrent requests cannot overcommit the bankroll.
  const held = await all(tx, `SELECT stake FROM shan_bets WHERE hand_id = ? AND status = 'held'`, [handId]);
  const exposure = held.reduce((sum, bet) => sum + BigInt(bet.stake) * 3n, BigInt(stake) * 3n);
  if (exposure > BigInt(hand.remaining_bankroll)) throw badRequest('Banker bankroll cannot cover this bet');
  await applyGamePoints(tx, userId, -reserved, 'bet', { note: `Shan hand ${handId}: reserve` });
  const bet = await one(tx, `INSERT INTO shan_bets(hand_id, user_id, request_id, stake, reserved, status)
    VALUES (?, ?, ?, ?, ?, 'held') RETURNING id, hand_id, stake, reserved, status`, [handId, userId, requestId, stake, reserved]);
  return { ...bet, replay: false };
}
