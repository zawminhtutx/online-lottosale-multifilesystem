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

// Winner-less round: each participant pays 5% of their own stake, rounded upward to a whole point.
// This is arithmetic only; actual fee routing and interactions with wrong shows need final rules.
export function noWinnerFee(gameFee) {
  if (!Number.isSafeInteger(gameFee) || gameFee < 0) throw new RangeError('Invalid game fee');
  const fee = Number((BigInt(gameFee) * 5n + 99n) / 100n);
  return { fee, remainder: gameFee - fee };
}
