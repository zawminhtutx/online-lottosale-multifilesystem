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

export function canCoverMinimumBet(initialBankroll, bankroll, percent = 10) {
  if (!Number.isSafeInteger(bankroll) || bankroll < 0) throw new RangeError('Invalid bankroll');
  return BigInt(bankroll) >= BigInt(minimumBet(initialBankroll, percent)) * 3n;
}

// Reserve the whole maximum loss before accepting the bet, not just the stake.
export function requiredBetReserve(stake, balance, initialBankroll, percent = 10) {
  if (![stake, balance].every(Number.isSafeInteger) || stake <= 0 || balance < 0) throw new RangeError('Invalid bet amounts');
  if (stake < minimumBet(initialBankroll, percent)) throw new RangeError('Bet is below the minimum');
  const reserve = stake * 3;
  if (!Number.isSafeInteger(reserve)) throw new RangeError('Bet amount too large');
  if (balance < reserve) throw new RangeError('Insufficient balance for maximum loss');
  return reserve;
}

export function settlePlayerWin(bankroll, stake, multiplier, reserved, feePercent = 5) {
  if (![bankroll, stake, multiplier, reserved].every(Number.isSafeInteger) || bankroll < 0 || stake <= 0 || multiplier < 1 || multiplier > 3 || reserved < stake) {
    throw new RangeError('Invalid settlement amounts');
  }
  const requested = stake * multiplier;
  if (!Number.isSafeInteger(requested)) throw new RangeError('Settlement amount too large');
  const profit = Math.min(bankroll, requested);
  const commission = fee(profit, feePercent);
  if (!Number.isSafeInteger(reserved + profit)) throw new RangeError('Return amount too large');
  return { bankroll: bankroll - profit, profit, commission, playerReturn: reserved + profit - commission };
}

export function settlePlayerLoss(bankroll, stake, multiplier, reserved) {
  if (![bankroll, stake, multiplier, reserved].every(Number.isSafeInteger) || bankroll < 0 || stake <= 0 || multiplier < 1 || multiplier > 3 || reserved < 0) {
    throw new RangeError('Invalid settlement amounts');
  }
  const requested = stake * multiplier;
  if (!Number.isSafeInteger(requested)) throw new RangeError('Settlement amount too large');
  if (reserved < requested) throw new RangeError('Insufficient reserved balance');
  const loss = requested;
  if (!Number.isSafeInteger(bankroll + loss)) throw new RangeError('Bankroll too large');
  return { bankroll: bankroll + loss, loss, refund: reserved - loss };
}

export function closeBankerTurn(initial, bankroll, feePercent = 5) {
  if (![initial, bankroll].every(Number.isSafeInteger) || initial < 0 || bankroll < 0) throw new RangeError('Invalid bankroll');
  const commission = fee(Math.max(0, bankroll - initial), feePercent);
  return { commission, bankerReturn: bankroll - commission };
}
