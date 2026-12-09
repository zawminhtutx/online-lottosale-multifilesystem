import { wrongShowGameFee } from './compensation.js';
import { settleLoneCardUnits } from './lone-cards.js';

// Provisional arithmetic only, not a wallet settlement. Eligible recipients and finalized လုံးဖဲ
// units must be supplied by the future game rules; do not call once per wrong show as a round payout.
export function previewWrongShowSettlement({ offenderId, players, gameFee, loneRate }) {
  if (!Array.isArray(players) || !players.some((player) => player.userId === offenderId)) {
    throw new RangeError('Wrong-show player must participate');
  }
  const lone = settleLoneCardUnits(players, loneRate);
  const fee = wrongShowGameFee({ offenderId, recipientIds: players.map((player) => player.userId).filter((id) => id !== offenderId), gameFee });
  const totals = new Map(lone.balances.map(({ userId, delta }) => [userId, delta]));
  for (const { from, to, points } of fee.transfers) {
    const debit = totals.get(from) - points;
    const credit = totals.get(to) + points;
    if (!Number.isSafeInteger(debit) || !Number.isSafeInteger(credit)) throw new RangeError('Settlement amount exceeds safe range');
    totals.set(from, debit);
    totals.set(to, credit);
  }
  return { gameFeeTransfers: fee.transfers, loneTransfers: lone.transfers,
    balances: players.map(({ userId }) => ({ userId, delta: totals.get(userId) })) };
}

// A normal round with no eliminated players: each opponent pays the winner one game fee, while
// လုံးဖဲ is settled independently between every pair. Do not use for a round with prior wrong shows
// until the remaining double-payment rule has been resolved. This function does not touch wallets.
export function previewWinnerSettlement({ players, winnerId, gameFee, loneRate, hadWrongShow }) {
  if (hadWrongShow !== false) throw new RangeError('Wrong-show rounds require separate rules');
  if (!Array.isArray(players) || !players.some((player) => player.userId === winnerId) ||
      !Number.isSafeInteger(gameFee) || gameFee < 0) throw new RangeError('Invalid winner settlement');
  const lone = settleLoneCardUnits(players, loneRate);
  const balances = new Map(lone.balances.map(({ userId, delta }) => [userId, delta]));
  const gameFeeTransfers = [];
  for (const player of players) {
    if (player.userId === winnerId) continue;
    const debit = balances.get(player.userId) - gameFee;
    const credit = balances.get(winnerId) + gameFee;
    if (!Number.isSafeInteger(debit) || !Number.isSafeInteger(credit)) throw new RangeError('Settlement amount exceeds safe range');
    balances.set(player.userId, debit);
    balances.set(winnerId, credit);
    gameFeeTransfers.push({ from: player.userId, to: winnerId, points: gameFee });
  }
  return { gameFeeTransfers, loneTransfers: lone.transfers,
    balances: players.map(({ userId }) => ({ userId, delta: balances.get(userId) })) };
}
