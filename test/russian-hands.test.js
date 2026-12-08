import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  CARDS_PER_HAND, cardKey, dealHands, handHolds, isPermutationOf, shuffledDeck, TIERS,
} from '../src/services/russian-cards.js';
import {
  categoryLabel, compareTiers, evaluateTier, readArrangement,
} from '../src/services/russian-hands.js';

// ရာရှင် hand reading. Scoring is not written yet and is not tested here: this file pins down which
// hand is better and whether an arrangement is ဖဲပျက် (docs/russian-plan.md §3.4).

const SUITS = { s: 'spades', h: 'hearts', d: 'diamonds', c: 'clubs' };
// 'Ks Kd 7c' -> three cards. The suit is the last character, the rank is what is left.
const cards = (text) => text.split(' ').map((token) => ({
  rank: token.slice(0, -1), suit: SUITS[token.slice(-1)],
}));
const read = (text, options) => evaluateTier(cards(text), options);
const better = (a, b, options) => compareTiers(read(a, options), read(b, options));

test('the deck is fifty-two distinct cards and a deal is thirteen each', () => {
  const deck = shuffledDeck();
  assert.equal(deck.length, 52);
  assert.equal(new Set(deck.map(cardKey)).size, 52);
  for (const players of [2, 3, 4]) {
    const hands = dealHands(players);
    assert.equal(hands.length, players);
    for (const hand of hands) assert.equal(hand.length, CARDS_PER_HAND);
    // No card is dealt twice, and at a short table the rest of the deck simply stays out.
    const dealt = hands.flat().map(cardKey);
    assert.equal(new Set(dealt).size, players * CARDS_PER_HAND);
  }
  assert.throws(() => dealHands(1), RangeError);
  assert.throws(() => dealHands(5), RangeError);
  // Three tiers, 3 + 5 + 5, which is the whole hand.
  assert.equal(TIERS.reduce((n, tier) => n + tier.size, 0), CARDS_PER_HAND);
});

test('a hand is only ever played with the cards it was dealt', () => {
  const hand = cards('As Ks Qs Js 10s 9s 8s 7s 6s 5s 4s 3s 2s');
  assert.ok(isPermutationOf(hand, [...hand].reverse()));
  assert.ok(handHolds(hand, cards('As Ks')));
  // A card never dealt, the same card twice, and a hand of the wrong size are all refused.
  assert.ok(!isPermutationOf(hand, [...hand.slice(1), { rank: 'A', suit: 'hearts' }]));
  assert.ok(!isPermutationOf(hand, Array(13).fill(hand[0])));
  assert.ok(!isPermutationOf(hand, hand.slice(1)));
  assert.ok(!handHolds(hand, cards('Ah')));
  assert.ok(!handHolds(hand, cards('As As')));
});

test('five cards are read as the hand they are', () => {
  assert.equal(read('As Ks Qs Js 10s').category, 'straight_flush');
  assert.equal(read('9h 9d 9c 9s 4h').category, 'quads');
  assert.equal(read('9h 9d 9c 4s 4h').category, 'full_house');
  assert.equal(read('Ah Kh 9h 5h 2h').category, 'flush');
  assert.equal(read('9s 8d 7c 6h 5s').category, 'straight');
  assert.equal(read('9h 9d 9c 5s 2h').category, 'trips');
  assert.equal(read('9h 9d 5c 5s 2h').category, 'two_pair');
  assert.equal(read('9h 9d 7c 5s 2h').category, 'pair');
  assert.equal(read('Ah Kd Qc Js 9h').category, 'high_card');
});

test('three cards can only be high card, a pair or three of a kind', () => {
  assert.equal(read('9h 9d 9c').category, 'trips');
  assert.equal(read('Ks Kd 7c').category, 'pair');
  assert.equal(read('Ah Kd Qc').category, 'high_card');
  // THE TOP HAND HAS NO STRAIGHTS AND NO FLUSHES. A three-card run and three of one suit are read
  // as high card and nothing more — the rules of this game do not have those hands at the top, and
  // reporting one would make the foul check compare a category that does not exist.
  assert.equal(read('Qs Jh 10d').category, 'high_card');
  assert.equal(read('Qs Js 10s').category, 'high_card');
  assert.equal(read('As Ks Qs').category, 'high_card');
  // Which also means a three-card run does NOT beat a pair of twos.
  assert.equal(better('Qs Js 10s', '2h 2d 5c'), -1);
  assert.throws(() => read('As Ks'), RangeError);
  assert.throws(() => read('As Ks Qs Js'), RangeError);
});

test('a stronger kind beats a weaker one whatever the cards', () => {
  assert.equal(better('2s 3s 4s 5s 6s', 'As Ad Ac Ah Kd'), 1);   // the lowest straight flush beats four aces
  assert.equal(better('2h 2d 2c 3s 3h', 'Ah Kh Qh Jh 9h'), 1);   // the lowest full house beats an ace-high flush
  assert.equal(better('Ah Kh Qh Jh 9h', 'As Kd Qc Js 10h'), 1);  // any flush beats any straight
  assert.equal(better('2s 2d 2c 7s 9h', 'Ah Ad Ks Kd Qc'), 1);   // the lowest trips beat aces up
});

test('two hands of one kind are separated by the cards that decide them, kickers and all', () => {
  assert.equal(better('9h 9d 9c 4s 4h', '8h 8d 8c As Ah'), 1);   // the trip rank decides a full house
  assert.equal(better('Ks Kd 9c 9s 4h', 'Ks Kd 9c 9s 3h'), 1);   // down to the last kicker
  assert.equal(better('Ks Kd 9c 9s 4h', 'Ks Kd 9c 9s 4d'), 0);   // and suits never decide anything
  assert.equal(better('Ah Kd Qc Js 9h', 'Ah Kd Qc Js 8h'), 1);
});

test('the wheel is a house rule, and it is carried on the game', () => {
  // A-2-3-4-5 the lowest straight of all: under 2-3-4-5-6.
  assert.equal(better('5s 4s 3s 2h Ah', '6s 5d 4c 3h 2s', { wheel: 'low' }), -1);
  // Or second highest: above 9-10-J-Q-K and below 10-J-Q-K-A.
  assert.equal(better('5s 4s 3s 2h Ah', 'Ks Qd Jc 10h 9s', { wheel: 'second_highest' }), 1);
  assert.equal(better('5s 4s 3s 2h Ah', 'As Kd Qc Jh 10s', { wheel: 'second_highest' }), -1);
  // Either way it is a straight, and named by both its ends so nobody has to guess which rule is on.
  assert.equal(read('5s 4s 3s 2h Ah', { wheel: 'low' }).category, 'straight');
  assert.equal(read('5s 4s 3s 2h Ah').label, `A-5 ${categoryLabel('straight')}`);
  // K-A-2-3-4 is not a run wrapped round the end: it is nothing.
  assert.equal(read('Ks Ah 2d 3c 4s').category, 'high_card');
});

test('a three-card hand against a five-card one is compared on what defines it, not on kickers', () => {
  // This is the comparison the foul check is made of, and the one that is easy to get wrong.
  assert.equal(better('2s 2d 2c', 'As Ad Kc Kh 3s'), 1);        // trips beat two pair, whatever the ranks
  assert.equal(better('Ks Kd 2c', 'Ah Ad 7c 5s 3h'), -1);       // a pair of kings loses to a pair of aces
  assert.equal(better('Ah Kd Qc', 'As Ks Qs Js 9s'), -1);       // high card A against a flush
  // Both high card, and the same three highest cards: equal on what decides them.
  assert.equal(better('Ah Kd Qc', 'As Ks Qs Js 9h'), 0);
  // A TIE IS NOT A FOUL. A three-card pair has one kicker and a five-card pair has three; the
  // kickers are not playing the same part, so equal pairs are equal and nothing is fouled.
  assert.equal(better('Ks Kd 2c', 'Kh Kc As Qd Js'), 0);
  assert.equal(better('Ks Kd As', 'Kh Kc 4s 3d 2h'), 0);
  assert.equal(better('7h 5d 2c', '7s 4d 3c 2h 5s'), 0);        // high card 7 both ways
});

test('an arrangement is legal while top <= middle <= bottom', () => {
  const hand = cards('As Ad Ks Kd Kc 9s 9d 9c 4s 4d 3s 3d 2s');
  const legal = readArrangement({
    top: cards('3s 3d 2s'),                 // a pair of threes
    middle: cards('9s 9d 9c 4s 4d'),        // nines full of fours
    bottom: cards('As Ad Ks Kd Kc'),        // kings full of aces
  }, hand);
  assert.equal(legal.complete, true);
  assert.equal(legal.foul, false);
  assert.equal(legal.reason, null);
  assert.deepEqual(legal.tiers.map((tier) => tier.category), ['pair', 'full_house', 'full_house']);
  assert.equal(legal.tiers[1].hand_label, '9 သုံးချပ် + 4 ကပ်');
});

test('ဖဲပျက်: the middle beating the bottom, or the top beating the middle', () => {
  const hand = cards('As Ad Ks Kd Kc 9s 9d 9c 4s 4d 3s 3d 2s');
  const middleTooBig = readArrangement({
    top: cards('3s 3d 2s'),
    bottom: cards('9s 9d 9c 4s 4d'),        // the two full houses the other way round
    middle: cards('As Ad Ks Kd Kc'),
  }, hand);
  assert.equal(middleTooBig.foul, true);
  assert.equal(middleTooBig.reason, 'middle_beats_bottom');
  assert.match(middleTooBig.message, /ဖဲပျက်/);

  const topTooBig = readArrangement({
    top: cards('Ks Kd Kc'),                 // three kings on top
    middle: cards('As Ad 4s 4d 2s'),        // aces up in the middle
    bottom: cards('9s 9d 9c 3s 3d'),
  }, hand);
  assert.equal(topTooBig.foul, true);
  assert.equal(topTooBig.reason, 'top_beats_middle');
});

test('an unfinished arrangement is not a foul, and says how far along it is', () => {
  const hand = cards('As Ad Ks Kd Kc 9s 9d 9c 4s 4d 3s 3d 2s');
  const part = readArrangement({ top: cards('3s 3d 2s'), middle: cards('9s 9d'), bottom: [] }, hand);
  assert.equal(part.complete, false);
  assert.equal(part.foul, false);
  assert.equal(part.placed, 5);
  assert.equal(part.of, 13);
  // Only a full tier is read; a half-built one reports what is in it and no category.
  assert.equal(part.tiers[0].category, 'pair');
  assert.equal(part.tiers[1].category, null);
  assert.equal(part.tiers[1].placed, 2);
  assert.equal(readArrangement({}, hand).placed, 0);
});

test('cutting a sorted hand 3 / 5 / 5 is NOT always legal — which is why the bot enumerates', () => {
  // The obvious shortcut, and the trap in it: the three lowest cards on top can still beat the
  // middle, because three cards only have to make a pair to beat five cards that make nothing.
  const hand = cards('2s 2d 3c 4s 5d 7c 8s 9d Jc Qs Kd Ah 10c');
  const sorted = [...hand];
  const naive = readArrangement({
    top: sorted.slice(0, 3), middle: sorted.slice(3, 8), bottom: sorted.slice(8, 13),
  }, hand);
  assert.equal(naive.complete, true);
  assert.equal(naive.tiers[0].category, 'pair');       // the two twos landed on top
  assert.equal(naive.tiers[1].category, 'high_card');
  assert.equal(naive.foul, true);
  assert.equal(naive.reason, 'top_beats_middle');
  // Moving one of the twos down fixes it, and a legal arrangement of this hand therefore exists —
  // that a legal one exists for EVERY hand is the bot's business (test/russian-bot.test.js).
  const fixed = readArrangement({
    top: cards('3c 4s 5d'), middle: cards('2s 2d 7c 8s 9d'), bottom: cards('Jc Qs Kd Ah 10c'),
  }, hand);
  assert.equal(fixed.foul, false);
});

test('reading an arrangement never throws, whatever the cut', () => {
  // The server reads whatever a client submits before it decides anything about it, so this has to
  // be total over every shape of input the route lets through (services/russian-game.js).
  for (let round = 0; round < 100; round += 1) {
    for (const hand of dealHands(4)) {
      const shuffled = [...hand].sort(() => Math.random() - 0.5);
      const found = readArrangement({
        top: shuffled.slice(0, 3), middle: shuffled.slice(3, 8), bottom: shuffled.slice(8, 13),
      }, hand);
      assert.equal(found.complete, true);
      assert.equal(typeof found.foul, 'boolean');
      if (found.foul) assert.ok(['top_beats_middle', 'middle_beats_bottom'].includes(found.reason));
    }
  }
});
