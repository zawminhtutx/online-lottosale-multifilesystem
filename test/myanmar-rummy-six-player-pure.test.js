import test from 'node:test';
import assert from 'node:assert/strict';
import { findCompleteRummyHand, rummyRequirePure } from '../src/games/myanmar-rummy/melds.js';

const base = { allowAllJokers: false, maxJokersPerMeld: 1, minPureRuns: 1 };
// The photographed hand: every card sits in a meld, and the only run uses a joker.
const hand = [
  'joker:0', 'd0:spades:8', 'd0:spades:9',
  'd0:clubs:3', 'joker:2', 'd1:clubs:3',
  'd0:clubs:8', 'd0:diamonds:8', 'd0:hearts:8',
  'joker:3', 'd0:spades:J', 'd0:hearts:J', 'd0:diamonds:J',
];

test('3 to 5 players still need a pure sequence; 6 players do not', () => {
  assert.equal(rummyRequirePure(3), true);
  assert.equal(rummyRequirePure(4), true);
  assert.equal(rummyRequirePure(5), true);
  assert.equal(rummyRequirePure(6), false);
  assert.equal(findCompleteRummyHand(hand, { ...base, requirePure: rummyRequirePure(3) }).status, 'not_found');
  assert.equal(findCompleteRummyHand(hand, { ...base, requirePure: rummyRequirePure(6) }).status, 'found');
});
