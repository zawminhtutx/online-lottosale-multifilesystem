import { one } from '../db.js';
import { badRequest, notFound } from '../errors.js';
import { applyGamePoints, gamePointBalance } from './game-points.js';
import { settlePlayerLoss, settlePlayerWin } from './shan-settlement.js';
import { shanTurnFees } from './shan-fees.js';
import { maxShanMultiplier, shanTurnRates } from './shan-rates.js';
import { creditShanHouseFee, moveShanHouseFunds } from './shan-house-wallet.js';

// Server-only settlement primitive. The game engine must determine outcome and
// multiplier from validated hands; never expose these inputs to clients.
// Caller must run this inside the same write transaction as the game update.
export async function settleHeldBet(tx, { betId, outcome, multiplier, bankerCards = null, playerCards = null }) {
  if (!Number.isSafeInteger(betId) || betId < 1 || !['win', 'loss'].includes(outcome)
      || !Number.isSafeInteger(multiplier) || multiplier < 1 || multiplier > 20) {
    throw badRequest('Invalid settlement');
  }
  const bet = await one(tx, `SELECT b.*, h.status AS hand_status, t.id AS turn_id, t.remaining_bankroll, t.status AS turn_status
    FROM shan_bets b JOIN shan_hands h ON h.id = b.hand_id JOIN shan_banker_turns t ON t.id = h.turn_id WHERE b.id = ?`, [betId]);
  if (!bet) throw notFound('Bet not found');
  if (bet.status !== 'held') throw badRequest('Bet already settled');
  if (bet.hand_status !== 'playing' || bet.turn_status !== 'active') throw badRequest('Hand is not in play');
  const turnRates = await shanTurnRates(tx, bet.turn_id);
  const maxMult = maxShanMultiplier(turnRates);
  if (multiplier > maxMult) throw badRequest('Invalid settlement');
  let bankroll, payout = 0, fee = 0;
  if (outcome === 'win') {
    const fees = await shanTurnFees(tx, bet.turn_id);
    const result = settlePlayerWin(bet.remaining_bankroll, bet.stake, multiplier, bet.reserved, fees.player_win_fee_percent, maxMult);
    bankroll = result.bankroll;
    payout = result.profit;
    fee = result.commission;
    await creditShanHouseFee(tx, { amount: fee, requestId: `shan_house_fee_bet_${bet.id}`, turnId: bet.turn_id, note: `Player win fee for bet ${bet.id}` });
    await applyGamePoints(tx, bet.user_id, bet.reserved, 'refund', { note: `Shan bet ${bet.id}: release reserve` });
    if (payout > fee) await applyGamePoints(tx, bet.user_id, payout - fee, 'win', { note: `Shan bet ${bet.id}: net winnings` });
  } else {
    const result = settlePlayerLoss(bet.remaining_bankroll, bet.stake, multiplier, bet.reserved, maxMult);
    bankroll = result.bankroll;
    if (result.refund) await applyGamePoints(tx, bet.user_id, result.refund, 'refund', { note: `Shan bet ${bet.id}: unused reserve` });
  }
  await tx.execute({ sql: 'UPDATE shan_banker_turns SET remaining_bankroll = ? WHERE id = ?', args: [bankroll, bet.turn_id] });
  await tx.execute({ sql: `UPDATE shan_bets SET status = 'settled', payout = ?, fee = ?, outcome = ?, multiplier = ?,
    settled_banker_cards = ?, settled_player_cards = ? WHERE id = ?`,
    args: [payout, fee, outcome, multiplier, bankerCards ? JSON.stringify(bankerCards) : null, playerCards ? JSON.stringify(playerCards) : null, bet.id] });
  const localBot = await one(tx, "SELECT value FROM settings WHERE key = 'shan_local_funded_bot_player_id'");
  if (localBot && Number(localBot.value) === bet.user_id) {
    const balance = await gamePointBalance(tx, bet.user_id);
    if (balance > 0) {
      await applyGamePoints(tx, bet.user_id, -balance, 'withdraw', { note: `Shan local bot player bet ${bet.id}: return to house` });
      await moveShanHouseFunds(tx, { requestId: `shan_house_bot_player_return_${bet.id}`, type: 'bankroll_return',
        amount: balance, turnId: bet.turn_id, note: `Bot player return for bet ${bet.id}` });
    }
  }
  return { betId: bet.id, payout, fee, bankroll };
}
