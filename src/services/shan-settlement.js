// Pure calculations only: callers must apply wallet and game changes atomically.
// Fees are rounded down to whole kyat; this policy must be confirmed before use.
const fee = (profit, percent) => {
  if (!Number.isInteger(percent) || percent < 0 || percent > 100) throw new RangeError('Invalid fee percent');
  return Number((BigInt(profit) * BigInt(percent)) / 100n);
};

export function minimumBet(initialBankroll, percent = 10) {
  if (!Number.isSafeInteger(initialBankroll) || initialBankroll < 50) throw new RangeError('Bankroll must be at least 50');
  if (!Number.isInteger(percent) || percent < 1 || percent > 33) throw new RangeError('Invalid minimum bet percentage');
  return Number((BigInt(initialBankroll) * BigInt(percent) + 99n) / 100n);
}

// Default highest public-table odds (၃လုံးတူ). Admin may raise/lower via shan rates;
// callers should pass the configured max when known.
export const MAX_HAND_MULTIPLIER = 5;

// Whether a bankroll is big enough to open a turn with: the minimum bet, max-အဆ times over, which
// is the most one hand can take off the banker. This is asked of a banker sitting down, never of
// one already playing — see bankerTurnIsOver.
export function canCoverMinimumBet(initialBankroll, bankroll, percent = 10, maxMultiplier = MAX_HAND_MULTIPLIER) {
  if (!Number.isSafeInteger(bankroll) || bankroll < 0) throw new RangeError('Invalid bankroll');
  if (!Number.isSafeInteger(maxMultiplier) || maxMultiplier < 1) throw new RangeError('Invalid max multiplier');
  return BigInt(bankroll) >= BigInt(minimumBet(initialBankroll, percent)) * BigInt(maxMultiplier);
}

// A banker plays on until the money is gone: the turn ends when the bankroll reaches nought, bot and
// player banker alike. Not when it falls below the minimum bet — a banker with something left still
// banks the next hand, and a win larger than what is left is paid out of what is there
// (settlePlayerWin caps the profit at the bankroll). The five hands of a game end a turn too,
// whatever is left in it.
export function bankerTurnIsOver(bankroll) {
  if (!Number.isSafeInteger(bankroll) || bankroll < 0) throw new RangeError('Invalid bankroll');
  return bankroll === 0;
}

// Reserve the whole maximum loss before accepting the bet, not just the stake.
export function requiredBetReserve(stake, balance, initialBankroll, percent = 10, maxMultiplier = MAX_HAND_MULTIPLIER) {
  if (![stake, balance].every(Number.isSafeInteger) || stake <= 0 || balance < 0) throw new RangeError('Invalid bet amounts');
  if (!Number.isSafeInteger(maxMultiplier) || maxMultiplier < 1) throw new RangeError('Invalid max multiplier');
  if (stake < minimumBet(initialBankroll, percent)) throw new RangeError('Bet is below the minimum');
  const reserve = stake * maxMultiplier;
  if (!Number.isSafeInteger(reserve)) throw new RangeError('Bet amount too large');
  if (balance < reserve) throw new RangeError('Insufficient balance for maximum loss');
  return reserve;
}

export function settlePlayerWin(bankroll, stake, multiplier, reserved, feePercent = 5, maxMultiplier = MAX_HAND_MULTIPLIER) {
  if (![bankroll, stake, multiplier, reserved].every(Number.isSafeInteger) || bankroll < 0 || stake <= 0 || multiplier < 1 || multiplier > maxMultiplier || reserved < stake) {
    throw new RangeError('Invalid settlement amounts');
  }
  const requested = stake * multiplier;
  if (!Number.isSafeInteger(requested)) throw new RangeError('Settlement amount too large');
  const profit = Math.min(bankroll, requested);
  const commission = fee(profit, feePercent);
  if (!Number.isSafeInteger(reserved + profit)) throw new RangeError('Return amount too large');
  return { bankroll: bankroll - profit, profit, commission, playerReturn: reserved + profit - commission };
}

export function settlePlayerLoss(bankroll, stake, multiplier, reserved, maxMultiplier = MAX_HAND_MULTIPLIER) {
  if (![bankroll, stake, multiplier, reserved].every(Number.isSafeInteger) || bankroll < 0 || stake <= 0 || multiplier < 1 || multiplier > maxMultiplier || reserved < 0) {
    throw new RangeError('Invalid settlement amounts');
  }
  const requested = stake * multiplier;
  if (!Number.isSafeInteger(requested)) throw new RangeError('Settlement amount too large');
  if (reserved < requested) throw new RangeError('Insufficient reserved balance');
  const loss = requested;
  if (!Number.isSafeInteger(bankroll + loss)) throw new RangeError('Bankroll too large');
  return { bankroll: bankroll + loss, loss, refund: reserved - loss };
}

// Closing a banker's turn. `putIn` is everything the banker staked: what they sat down with, plus
// anything they topped the bankroll up with while the turn ran (db/migrations/040). The fee is
// charged on the winnings alone, so the banker's own money comes back untaxed.
export function closeBankerTurn(putIn, bankroll, feePercent = 5) {
  if (![putIn, bankroll].every(Number.isSafeInteger) || putIn < 0 || bankroll < 0) throw new RangeError('Invalid bankroll');
  const commission = fee(Math.max(0, bankroll - putIn), feePercent);
  return { commission, bankerReturn: bankroll - commission };
}
