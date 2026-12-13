// Pure calculation only. Callers must pass the per-recipient amount and the explicitly eligible
// participants from the round's approved rules; this function does not move wallet balances.
export function wrongShowCompensation({ offenderId, recipientIds, pointsPerRecipient }) {
  if (!Number.isSafeInteger(offenderId) || offenderId <= 0 || !Array.isArray(recipientIds) ||
      recipientIds.some((id) => !Number.isSafeInteger(id) || id <= 0 || id === offenderId) ||
      new Set(recipientIds).size !== recipientIds.length ||
      !Number.isSafeInteger(pointsPerRecipient) || pointsPerRecipient < 0) {
    throw new RangeError('Invalid wrong-show compensation');
  }
  const total = pointsPerRecipient * recipientIds.length;
  if (!Number.isSafeInteger(total)) throw new RangeError('Wrong-show compensation exceeds safe integer range');
  return {
    offenderId, total,
    transfers: recipientIds.map((recipientId) => ({ from: offenderId, to: recipientId, points: pointsPerRecipient })),
  };
}

// The game-fee portion is owed to every eligible opponent at the room's agreed game fee.
export function wrongShowGameFee({ offenderId, recipientIds, gameFee }) {
  return wrongShowCompensation({ offenderId, recipientIds, pointsPerRecipient: gameFee });
}

// Winner-less round: each participant pays house_fee_percent of their own stake (default 5%),
// rounded upward to a whole point. Admin sets the percent; room creators cannot.
export function noWinnerFee(gameFee, feePercent = 5) {
  if (!Number.isSafeInteger(gameFee) || gameFee < 0) throw new RangeError('Invalid game fee');
  if (!Number.isInteger(feePercent) || feePercent < 0 || feePercent > 100) throw new RangeError('Invalid fee percent');
  const fee = Number((BigInt(gameFee) * BigInt(feePercent) + 99n) / 100n);
  return { fee, remainder: gameFee - fee };
}

/** House cut of a positive settlement delta (နိုင်သူထံမှ အကောက်). */
export function rummyHouseFee(delta, feePercent = 5) {
  if (!Number.isSafeInteger(delta) || delta <= 0) return 0;
  if (!Number.isInteger(feePercent) || feePercent < 0 || feePercent > 100) return 0;
  return Number((BigInt(delta) * BigInt(feePercent)) / 100n);
}
