import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canCoverMinimumBet, closeBankerTurn, minimumBet, requiredBetReserve, settlePlayerLoss, settlePlayerWin } from '../src/services/shan-settlement.js';

test('win pays only available bankroll and charges fee on actual profit', () => {
  assert.deepEqual(settlePlayerWin(1500, 1000, 2, 3000), { bankroll: 0, profit: 1500, commission: 75, playerReturn: 4425 });
});

test('bets require enough balance for the maximum possible loss', () => {
  assert.equal(minimumBet(5000), 500);
  assert.equal(minimumBet(30000), 3000);
  assert.equal(requiredBetReserve(1000, 3000, 5000), 3000);
  assert.throws(() => requiredBetReserve(499, 3000, 5000), /below the minimum/);
  assert.throws(() => requiredBetReserve(1000, 2999, 5000), /Insufficient balance/);
  assert.equal(canCoverMinimumBet(30000, 8999), false);
  assert.equal(canCoverMinimumBet(30000, 9000), true);
});

test('player losses increase the bankroll and release unused reserve', () => {
  assert.deepEqual(settlePlayerLoss(5000, 1000, 2, 3000), { bankroll: 7000, loss: 2000, refund: 1000 });
  assert.throws(() => settlePlayerLoss(5000, 1000, 3, 2000), /Insufficient reserved/);
});

test('banker turn fee applies only to profit', () => {
  assert.deepEqual(closeBankerTurn(30000, 40000), { commission: 500, bankerReturn: 39500 });
  assert.deepEqual(closeBankerTurn(30000, 25000), { commission: 0, bankerReturn: 25000 });
});

test('configured rates charge only profit and use whole kyat rounding', () => {
  assert.equal(settlePlayerWin(10000, 501, 1, 1503, 11).commission, 55);
  assert.equal(settlePlayerWin(10000, 500, 1, 1500, 0).commission, 0);
  assert.deepEqual(closeBankerTurn(10000, 12000, 17), { commission: 340, bankerReturn: 11660 });
  assert.equal(closeBankerTurn(10000, 8000, 100).commission, 0);
  assert.throws(() => closeBankerTurn(10000, 12000, 101), /Invalid fee percent/);
});
