import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arrangeRummyHand, rummyMeldInterpretations } from '../src/games/myanmar-rummy/melds.js';

const rules = { requirePure: true, allowAllJokers: false, maxJokersPerMeld: 2 };
test('auto arrangement groups ordered runs and sets and preserves every physical card', () => {
  const hand = ['d0:spades:4', 'd0:hearts:9', 'd0:spades:2', 'd0:clubs:9', 'd0:spades:3',
    'd0:diamonds:9', 'd0:spades:9', 'd0:hearts:K', 'd0:hearts:J', 'd0:hearts:Q',
    'd1:spades:2', 'd0:clubs:6', 'joker:0'];
  const original = [...hand];
  const result = arrangeRummyHand(hand, rules);
  const arranged = [...result.groups.flatMap(group => group.ids), ...result.unmatched];
  assert.deepEqual(hand, original);
  assert.deepEqual([...arranged].sort(), [...hand].sort());
  assert.ok(result.groups.some(group => group.type === 'set' && group.ids.length === 4));
  assert.ok(result.groups.some(group => group.ids.join(',') === 'd0:spades:2,d0:spades:3,d0:spades:4'));
  for (const group of result.groups) assert.ok(rummyMeldInterpretations(group.ids, rules).some(m => m.type === group.type));
  assert.throws(() => arrangeRummyHand([hand[0], hand[0]], rules), RangeError);
});
