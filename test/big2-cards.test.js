import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CARDS_PER_HAND, beats, cardValue, dealHands, handHolds, openingSeat, readPlay, removeCards, shuffledDeck,
} from '../src/services/big2-cards.js';

const c = (rank, suit) => ({ rank, suit });
const play = (...cards) => readPlay(cards);

test('the deck holds each of 52 cards once, and the 2 is the highest of them', () => {
  const deck = shuffledDeck();
  assert.equal(deck.length, 52);
  assert.equal(new Set(deck.map(({ rank, suit }) => `${rank}:${suit}`)).size, 52);
  // ၃ ဒေါင့် is the lowest card in the game and ၂ စပိတ် the highest; the order between them runs
  // ၃ ၄ … K A ၂, with ဒေါင့် ညှင်း ဟက် စပိတ် inside each rank.
  assert.equal(cardValue(c('3', 'diamonds')), 0);
  assert.equal(cardValue(c('2', 'spades')), 51);
  assert.ok(cardValue(c('2', 'diamonds')) > cardValue(c('A', 'spades')));
  assert.ok(cardValue(c('A', 'diamonds')) > cardValue(c('K', 'spades')));
  assert.ok(cardValue(c('5', 'spades')) > cardValue(c('5', 'hearts')));
  assert.ok(cardValue(c('5', 'hearts')) > cardValue(c('5', 'clubs')));
  assert.ok(cardValue(c('5', 'clubs')) > cardValue(c('5', 'diamonds')));
});

test('thirteen cards each, at a table of two, three or four', () => {
  for (const players of [2, 3, 4]) {
    const hands = dealHands(players);
    assert.equal(hands.length, players);
    for (const hand of hands) assert.equal(hand.length, CARDS_PER_HAND);
    // No card is dealt twice, and what is left over simply stays out of the game.
    const dealt = hands.flat().map(({ rank, suit }) => `${rank}:${suit}`);
    assert.equal(new Set(dealt).size, players * CARDS_PER_HAND);
  }
  assert.throws(() => dealHands(1), /two to four/);
  assert.throws(() => dealHands(5), /two to four/);
});

test('a play is one, two, three or five cards, and nothing else', () => {
  assert.equal(play(c('5', 'hearts')).kind, 'single');
  assert.equal(play(c('5', 'hearts'), c('5', 'clubs')).kind, 'pair');
  assert.equal(play(c('5', 'hearts'), c('5', 'clubs'), c('5', 'spades')).kind, 'triple');
  // Two cards of different ranks are not a pair, and four of a kind on its own is not a play.
  assert.equal(play(c('5', 'hearts'), c('6', 'clubs')), null);
  assert.equal(play(c('5', 'hearts'), c('5', 'clubs'), c('5', 'spades'), c('5', 'diamonds')), null);
  // The same card twice is not a play either.
  assert.equal(play(c('5', 'hearts'), c('5', 'hearts')), null);
  assert.equal(play(), null);
});

test('the five-card hands are read and ranked straight, flush, full house, four, straight flush', () => {
  const straight = play(c('3', 'hearts'), c('4', 'clubs'), c('5', 'spades'), c('6', 'diamonds'), c('7', 'hearts'));
  const flush = play(c('3', 'spades'), c('5', 'spades'), c('7', 'spades'), c('9', 'spades'), c('J', 'spades'));
  const fullHouse = play(c('4', 'hearts'), c('4', 'clubs'), c('4', 'spades'), c('9', 'hearts'), c('9', 'clubs'));
  const four = play(c('6', 'hearts'), c('6', 'clubs'), c('6', 'spades'), c('6', 'diamonds'), c('K', 'hearts'));
  const straightFlush = play(c('3', 'clubs'), c('4', 'clubs'), c('5', 'clubs'), c('6', 'clubs'), c('7', 'clubs'));
  assert.deepEqual(
    [straight.kind, flush.kind, fullHouse.kind, four.kind, straightFlush.kind],
    ['straight', 'flush', 'full_house', 'four_of_a_kind', 'straight_flush'],
  );
  // The stronger kind wins however small its cards: a three-high straight flush beats four aces.
  const fourAces = play(c('A', 'hearts'), c('A', 'clubs'), c('A', 'spades'), c('A', 'diamonds'), c('3', 'hearts'));
  assert.ok(beats(straightFlush, fourAces));
  assert.ok(!beats(fourAces, straightFlush));
  assert.ok(beats(four, fullHouse));
  assert.ok(beats(fullHouse, flush));
  assert.ok(beats(flush, straight));
  assert.ok(!beats(straight, flush));
  // A straight does not wrap (A-2-3-4-5) and 2 is not a low end (2-3-4-5-6); J-Q-K-A-2 is the high straight.
  assert.equal(play(c('A', 'hearts'), c('2', 'clubs'), c('3', 'spades'), c('4', 'diamonds'), c('5', 'hearts')), null);
  assert.equal(play(c('2', 'hearts'), c('3', 'clubs'), c('4', 'spades'), c('5', 'diamonds'), c('6', 'hearts')), null);
  const highStraight = play(c('J', 'hearts'), c('Q', 'clubs'), c('K', 'spades'), c('A', 'diamonds'), c('2', 'hearts'));
  assert.equal(highStraight.kind, 'straight');
  assert.equal(play(c('10', 'hearts'), c('J', 'clubs'), c('Q', 'spades'), c('K', 'diamonds'), c('A', 'hearts')).kind, 'straight');
  assert.ok(beats(highStraight, play(c('10', 'hearts'), c('J', 'clubs'), c('Q', 'spades'), c('K', 'diamonds'), c('A', 'hearts'))));
  // Five cards that are none of the five hands are not a play at all.
  assert.equal(play(c('3', 'hearts'), c('4', 'clubs'), c('5', 'spades'), c('6', 'diamonds'), c('8', 'hearts')), null);
});

test('a play is answered by the same number of cards, and the better card decides', () => {
  const pair = play(c('9', 'hearts'), c('9', 'clubs'));
  assert.ok(beats(play(c('9', 'spades'), c('9', 'diamonds')), pair)); // the spade carries it
  assert.ok(!beats(play(c('9', 'clubs'), c('9', 'diamonds')), pair));
  assert.ok(beats(play(c('10', 'diamonds'), c('10', 'clubs')), pair));
  // Size is the first thing asked: a pair does not answer a single, nor five cards a pair.
  assert.ok(!beats(play(c('2', 'spades'), c('2', 'hearts')), play(c('3', 'diamonds'))));
  assert.ok(!beats(play(c('2', 'spades')), pair));
  // Nothing on the table: anything may be led.
  assert.ok(beats(play(c('3', 'diamonds')), null));
  assert.ok(!beats(null, pair));
  // Two full houses: the three of a kind decides, not the pair beside it.
  const nines = play(c('9', 'hearts'), c('9', 'clubs'), c('9', 'spades'), c('3', 'hearts'), c('3', 'clubs'));
  const fours = play(c('4', 'hearts'), c('4', 'clubs'), c('4', 'spades'), c('A', 'hearts'), c('A', 'clubs'));
  assert.ok(beats(nines, fours));
  // And two lots of four of a kind: the four decide, whatever the fifth card is.
  const fourSevens = play(c('7', 'hearts'), c('7', 'clubs'), c('7', 'spades'), c('7', 'diamonds'), c('3', 'hearts'));
  const fourFives = play(c('5', 'hearts'), c('5', 'clubs'), c('5', 'spades'), c('5', 'diamonds'), c('2', 'spades'));
  assert.ok(beats(fourSevens, fourFives));
});

test('the three of diamonds opens the game, or the lowest card dealt', () => {
  const withOpening = [[c('5', 'hearts')], [c('3', 'diamonds'), c('K', 'spades')], [c('4', 'clubs')]];
  assert.equal(openingSeat(withOpening), 1);
  // At a table of two or three the ၃ ဒေါင့် may not be in play at all; then the lowest card leads.
  const without = [[c('9', 'hearts'), c('J', 'spades')], [c('4', 'clubs'), c('A', 'spades')], [c('5', 'diamonds')]];
  assert.equal(openingSeat(without), 1);
});

test('a hand is only played out of the cards it holds', () => {
  const hand = [c('3', 'diamonds'), c('3', 'hearts'), c('9', 'spades')];
  assert.equal(handHolds(hand, [c('3', 'diamonds'), c('3', 'hearts')]), true);
  assert.equal(handHolds(hand, [c('3', 'diamonds'), c('3', 'clubs')]), false);
  // The same card cannot be played twice out of one hand.
  assert.equal(handHolds(hand, [c('3', 'diamonds'), c('3', 'diamonds')]), false);
  assert.deepEqual(removeCards(hand, [c('3', 'hearts')]), [c('3', 'diamonds'), c('9', 'spades')]);
});
