import { one } from '../db.js';
import { badRequest, notFound } from '../errors.js';
import { canCoverMinimumBet } from './shan-settlement.js';
import { turnMinimumBetPercent } from './shan-bet-policy.js';

// Internal only. Caller owns the write transaction and authorizes the banker.
export async function openNextHand(tx, turnId) {
  if (!Number.isSafeInteger(turnId) || turnId < 1) throw badRequest('Invalid banker turn');
  const turn = await one(tx, `SELECT t.id, t.hands_played, t.initial_bankroll, t.remaining_bankroll FROM shan_banker_turns t
    JOIN shan_rooms r ON r.id = t.room_id WHERE t.id = ? AND t.status = 'active' AND r.status = 'open'
      AND (r.expires_at IS NULL OR r.expires_at > datetime('now'))`, [turnId]);
  if (!turn) throw notFound('Active banker turn not found');
  if (turn.hands_played >= 5 || !canCoverMinimumBet(turn.initial_bankroll, turn.remaining_bankroll, await turnMinimumBetPercent(tx, turnId))) throw badRequest('Banker turn is complete');
  if (await one(tx, `SELECT id FROM shan_hands WHERE turn_id = ? AND status <> 'settled'`, [turnId])) throw badRequest('Previous hand is not settled');
  const hand = await one(tx, `INSERT INTO shan_hands(turn_id, hand_number, status, private_state)
    VALUES (?, ?, 'betting', '{}') RETURNING id, turn_id, hand_number, status`, [turnId, turn.hands_played + 1]);
  // A player who joined while a hand was running sits that hand out. This one opens only once every
  // earlier hand of the turn is settled, so whoever was waiting now plays from here.
  await tx.execute({ sql: `UPDATE shan_room_members SET wait_for_hand_id = NULL
    WHERE wait_for_hand_id IS NOT NULL AND room_id = (SELECT room_id FROM shan_banker_turns WHERE id = ?)`, args: [turnId] });
  return hand;
}
