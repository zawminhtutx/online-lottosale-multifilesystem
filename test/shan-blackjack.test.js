import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blackjackValue } from '../src/services/shan-blackjack.js';

const hand = (...ranks) => ranks.map((rank) => ({ rank }));

test('recognises the agreed blackjack combinations in either order', () => {
  for (const [high, low, value] of [
    ['A', '7', 18], ['A', '8', 19],
    ...['10', 'J', 'Q', 'K'].flatMap((rank) => [[rank, '8', 18], [rank, '9', 19]]),
  ]) {
    assert.equal(blackjackValue(hand(high, low)), value);
    assert.equal(blackjackValue(hand(low, high)), value);
  }
});

test('A and 9 and three-card hands are not blackjack', () => {
  assert.equal(blackjackValue(hand('A', '9')), null);
  assert.equal(blackjackValue(hand('10', '8', '2')), null);
  assert.equal(blackjackValue(hand('7', '8')), null);
});
