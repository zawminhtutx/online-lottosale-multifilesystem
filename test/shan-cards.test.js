import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareHands, points, sameSuitMultiplier, shuffledDeck } from '../src/services/shan-cards.js';

const c = (rank, suit) => ({ rank, suit });

test('deck contains each of 52 cards once', () => {
  const deck = shuffledDeck();
  assert.equal(deck.length, 52);
  assert.equal(new Set(deck.map(({ rank, suit }) => `${rank}:${suit}`)).size, 52);
});

test('normal points, two-card preference and same suit multipliers', () => {
  const a = [c('7', 'clubs'), c('8', 'diamonds')];
  const b = [c('2', 'spades'), c('2', 'hearts'), c('A', 'clubs')];
  assert.equal(points(a), 5);
  assert.ok(compareHands(a, b) > 0);
  assert.equal(sameSuitMultiplier([c('2', 'spades'), c('3', 'spades'), c('4', 'spades')]), 3);
});

test('blackjack compares total then senior rank', () => {
  assert.ok(compareHands([c('10', 'clubs'), c('9', 'hearts')], [c('J', 'spades'), c('8', 'hearts')]) > 0);
  assert.ok(compareHands([c('J', 'clubs'), c('8', 'clubs')], [c('10', 'spades'), c('8', 'hearts')]) > 0);
});
