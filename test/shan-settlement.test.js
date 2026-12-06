import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bankerTurnIsOver, canCoverMinimumBet, closeBankerTurn, minimumBet, requiredBetReserve, settlePlayerLoss, settlePlayerWin } from '../src/services/shan-settlement.js';
import { handMultiplier } from '../src/services/shan-cards.js';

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
  // That test is for a banker sitting down. One already playing stops only at nought, so the same
  // 8,999 that cannot open a turn carries on banking hands inside one.
  assert.equal(bankerTurnIsOver(8999), false);
  assert.equal(bankerTurnIsOver(1), false);
  assert.equal(bankerTurnIsOver(0), true);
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

// The multiplier comes off the winning hand's cards: two of one suit — or one rank — pay double,
// three pay triple. A bet reserves three times the stake, so a triple loss is always covered and a
// triple win is paid as far as the bankroll reaches.
test('hands of one suit or one rank pay double and triple all the way through a settlement', () => {
  const c = (rank, suit) => ({ rank, suit });
  assert.equal(handMultiplier([c('4', 'spades'), c('5', 'spades')]), 2);
  assert.equal(handMultiplier([c('8', 'spades'), c('8', 'hearts')]), 2); // a pair that stands
  assert.equal(handMultiplier([c('2', 'hearts'), c('3', 'hearts'), c('4', 'hearts')]), 3);
  assert.equal(handMultiplier([c('9', 'hearts'), c('9', 'spades'), c('9', 'clubs')]), 3);
  assert.equal(handMultiplier([c('2', 'hearts'), c('3', 'hearts'), c('4', 'clubs')]), 1);

  const stake = 1000;
  const reserved = requiredBetReserve(stake, 5000, 10000, 10);
  assert.equal(reserved, 3000);
  // Three of one suit: the player is paid three times the stake, the fee comes off that profit.
  const triple = settlePlayerWin(50000, stake, 3, reserved, 5);
  assert.equal(triple.profit, 3000);
  assert.equal(triple.commission, 150);
  assert.equal(triple.playerReturn, 3000 + 3000 - 150);
  // Two of one suit: double.
  assert.equal(settlePlayerWin(50000, stake, 2, reserved, 5).profit, 2000);
  // A triple loss takes the whole reserve and leaves nothing to refund.
  const lost = settlePlayerLoss(50000, stake, 3, reserved);
  assert.equal(lost.loss, 3000);
  assert.equal(lost.refund, 0);
  assert.equal(settlePlayerLoss(50000, stake, 2, reserved).refund, 1000);
});
