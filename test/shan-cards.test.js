import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareHands, handMultiplier, points, shuffledDeck } from '../src/services/shan-cards.js';

const c = (rank, suit) => ({ rank, suit });

test('deck contains each of 52 cards once', () => {
  const deck = shuffledDeck();
  assert.equal(deck.length, 52);
  assert.equal(new Set(deck.map(({ rank, suit }) => `${rank}:${suit}`)).size, 52);
});

test('points count to the last digit, and one suit or one rank multiplies the stake', () => {
  assert.equal(points([c('7', 'clubs'), c('8', 'diamonds')]), 5);
  assert.equal(points([c('2', 'spades'), c('2', 'hearts'), c('A', 'clubs')]), 5);
  assert.equal(points([c('K', 'spades'), c('J', 'hearts')]), 0);
  // Two cards of one suit pay double — a nine made of 4 + 5 in spades, for instance.
  assert.equal(handMultiplier([c('4', 'spades'), c('5', 'spades')]), 2);
  assert.equal(handMultiplier([c('4', 'spades'), c('5', 'hearts')]), 1);
  assert.equal(handMultiplier([c('2', 'spades'), c('3', 'spades'), c('4', 'spades')]), 3);
  // And so does a pair that stands: every pair worth four points or more (၂+၂, ၃+၃, ၄+၄ which is
  // ဒို, ၇+၇, ၈+၈, ၉+၉ which is ဒို). A pair is never of one suit, so it is read as one rank.
  for (const rank of ['2', '3', '4', '7', '8', '9']) {
    assert.equal(handMultiplier([c(rank, 'spades'), c(rank, 'hearts')]), 2, `${rank}+${rank} pays double`);
  }
  // Three of a kind pays triple; two of one rank out of three pay nothing extra.
  assert.equal(handMultiplier([c('2', 'spades'), c('2', 'hearts'), c('2', 'clubs')]), 3);
  assert.equal(handMultiplier([c('8', 'spades'), c('8', 'hearts'), c('5', 'clubs')]), 1);
});

test('equal points go to the better cards, not to the shorter hand', () => {
  // Both hands are eight: the five beats the four, so 5 + 3 takes it.
  assert.ok(compareHands([c('5', 'clubs'), c('3', 'hearts')], [c('4', 'spades'), c('4', 'hearts')]) > 0);
  assert.ok(compareHands([c('4', 'spades'), c('4', 'hearts')], [c('5', 'clubs'), c('3', 'hearts')]) < 0);
  // An ace is the highest card in a tie, so a three-card five beats a two-card five.
  assert.ok(compareHands([c('2', 'spades'), c('2', 'hearts'), c('A', 'clubs')], [c('7', 'clubs'), c('8', 'diamonds')]) > 0);
  // Same ranks: the higher suit wins — spade, heart, diamond, club.
  assert.ok(compareHands([c('5', 'spades'), c('3', 'hearts')], [c('5', 'diamonds'), c('3', 'clubs')]) > 0);
  assert.ok(compareHands([c('5', 'diamonds'), c('3', 'clubs')], [c('5', 'spades'), c('3', 'hearts')]) < 0);
  // The second card breaks a tie on the first.
  assert.ok(compareHands([c('9', 'spades'), c('6', 'hearts')], [c('9', 'hearts'), c('6', 'diamonds')]) > 0);
  // More points still win outright.
  assert.ok(compareHands([c('9', 'clubs'), c('K', 'clubs')], [c('A', 'spades'), c('7', 'spades')]) > 0);
});

test('blackjack beats a plain hand, then compares total and cards', () => {
  assert.ok(compareHands([c('10', 'clubs'), c('9', 'hearts')], [c('J', 'spades'), c('8', 'hearts')]) > 0);
  assert.ok(compareHands([c('J', 'clubs'), c('8', 'clubs')], [c('10', 'spades'), c('8', 'hearts')]) > 0);
  // A nine-point hand is still beaten by any blackjack.
  assert.ok(compareHands([c('A', 'spades'), c('8', 'spades')], [c('4', 'spades'), c('5', 'hearts')]) > 0);
  assert.ok(compareHands([c('4', 'spades'), c('5', 'hearts')], [c('A', 'spades'), c('8', 'spades')]) < 0);
  // Two 19s: the higher card decides, then the suit.
  assert.ok(compareHands([c('K', 'spades'), c('9', 'hearts')], [c('Q', 'spades'), c('9', 'clubs')]) > 0);
  assert.ok(compareHands([c('K', 'spades'), c('9', 'hearts')], [c('K', 'hearts'), c('9', 'clubs')]) > 0);
});
