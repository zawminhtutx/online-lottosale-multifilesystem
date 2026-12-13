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

// Normal win: each opponent pays the winner one game fee; လုံးဖဲ is pairwise for every seat.
// When players were folded for a wrong show mid-round, those offenders also pay one game fee to
// every other seat (and do not pay the winner a second time).
export function previewWinnerSettlement({ players, winnerId, gameFee, loneRate, hadWrongShow, wrongShowOffenders = [] }) {
  if (hadWrongShow !== false && !wrongShowOffenders.length) throw new RangeError('Wrong-show rounds require offender list');
  if (!Array.isArray(players) || !players.some((player) => player.userId === winnerId) ||
      !Number.isSafeInteger(gameFee) || gameFee < 0) throw new RangeError('Invalid winner settlement');
  const offenders = new Set(wrongShowOffenders);
  const lone = settleLoneCardUnits(players, loneRate);
  const balances = new Map(lone.balances.map(({ userId, delta }) => [userId, delta]));
  const gameFeeTransfers = [];
  const pay = (from, to, points) => {
    const debit = balances.get(from) - points;
    const credit = balances.get(to) + points;
    if (!Number.isSafeInteger(debit) || !Number.isSafeInteger(credit)) throw new RangeError('Settlement amount exceeds safe range');
    balances.set(from, debit);
    balances.set(to, credit);
    gameFeeTransfers.push({ from, to, points });
  };
  for (const offenderId of offenders) {
    for (const player of players) {
      if (player.userId === offenderId) continue;
      pay(offenderId, player.userId, gameFee);
    }
  }
  for (const player of players) {
    if (player.userId === winnerId || offenders.has(player.userId)) continue;
    pay(player.userId, winnerId, gameFee);
  }
  return { gameFeeTransfers, loneTransfers: lone.transfers,
    balances: players.map(({ userId }) => ({ userId, delta: balances.get(userId) })) };
}
