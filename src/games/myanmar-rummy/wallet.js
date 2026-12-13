import { gamePointBalances, gamePointsEnabled } from '../../services/game-points.js';
import { countLoneCardUnits } from './lone-cards.js';
import { noWinnerFee } from './compensation.js';

// Conservative estimate for the confirmed fee components only, not permission to debit a wallet.
// A declarer's face-down discard also counts, so at most 14 cards matter. Each matching pair counts
// as three units. Counting every
// selectable card is conservative, even when other players hold some of those same cards.
export function estimateRummyReserve({ playerCount, gameFee, loneRate, loneCards, feePercent = 5 }) {
  if (!Number.isInteger(playerCount) || playerCount < 3 || playerCount > 6 ||
      !Number.isSafeInteger(gameFee) || gameFee < 0 || !Number.isSafeInteger(loneRate) || loneRate < 0) {
    throw new RangeError('Invalid rummy reserve terms');
  }
  countLoneCardUnits([], loneCards); // validates selection without trusting client card details
  const selectableCards = Math.min(14, loneCards.faces.length * 2 + (loneCards.includeJokers ? 4 : 0));
  // Both indicator faces can add at most three owned physical cards (four units): the lower
  // indicator itself is set aside, and each face/color has exactly two physical cards.
  const maxUnits = Math.floor(selectableCards / 2) * 3 + selectableCards % 2 + 4;
  const noWinner = noWinnerFee(gameFee, feePercent).fee;
  const reserve = BigInt(playerCount - 1) * (BigInt(gameFee) + BigInt(maxUnits) * BigInt(loneRate)) + BigInt(noWinner);
  if (reserve > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('Rummy reserve exceeds safe range');
  return { reserve: Number(reserve), maxLoneUnits: maxUnits, noWinnerFee: noWinner };
}

// Pure check used by tests and settle preflight: every seat's reserved hold must cover its
// signed settlement delta plus the optional house fee (admin %).
export function reserveCoversSettlement({ reserve, balances, feePerPlayer = 0 }) {
  if (!Number.isSafeInteger(reserve) || reserve < 0 || !Number.isSafeInteger(feePerPlayer) || feePerPlayer < 0 ||
      !Array.isArray(balances) || balances.length < 3 || balances.length > 6) {
    throw new RangeError('Invalid reserve coverage check');
  }
  return balances.every(({ delta }) => {
    if (!Number.isSafeInteger(delta)) throw new RangeError('Invalid settlement delta');
    const amount = reserve + delta - feePerPlayer;
    return Number.isSafeInteger(amount) && amount >= 0;
  });
}

// Internal preflight only; callers must authorize the room and calculate each reserve from approved
// rules on the server. Never expose another player's balance in a public room response. This method
// deliberately neither holds nor settles funds; preflight alone is not a guarantee against races.
export async function inspectRummyWallets(tx, reservations) {
  if (!Array.isArray(reservations) || reservations.length < 3 || reservations.length > 6 ||
      reservations.some((entry) => !Number.isSafeInteger(entry?.userId) || entry.userId <= 0 ||
        !Number.isSafeInteger(entry?.required) || entry.required < 0) ||
      new Set(reservations.map((entry) => entry.userId)).size !== reservations.length) {
    throw new RangeError('Invalid rummy wallet reservations');
  }
  // applyGamePoints has a legacy lottery-wallet fallback; rummy must never use it.
  if (!await gamePointsEnabled(tx)) throw new Error('game_point_wallet_unavailable');
  const balances = await gamePointBalances(tx, reservations.map((entry) => entry.userId));
  const accounts = reservations.map(({ userId, required }) => {
    const available = balances.get(userId) ?? 0;
    return { userId, required, available, sufficient: available >= required };
  });
  return { ready: accounts.every((account) => account.sufficient), accounts };
}
