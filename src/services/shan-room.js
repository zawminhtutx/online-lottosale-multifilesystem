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
