import test from 'node:test';
import assert from 'node:assert/strict';
import { createRummyDeck } from '../src/games/myanmar-rummy/cards.js';
import {
  clearFeedRankOnDiscard, forgetRummyDiscards, rememberRummyEat, rummyDiscardRestriction, unlockMatchingRummyEat,
} from '../src/games/myanmar-rummy/discard-rules.js';

test('eaten card stays locked until the other physical copy is drawn from stock', () => {
  const cards = new Map(createRummyDeck().map(card => [card.id, card]));
  const first = cards.get('d0:spades:A'), duplicate = cards.get('d1:spades:A');
  const state = { players: [1, 2, 3], hands: { 1: [first, duplicate], 2: [], 3: [] } };
  rememberRummyEat(state, 1, first);
  assert.equal(rummyDiscardRestriction(state, 1, first), 'cannot_return_eaten_card');
  unlockMatchingRummyEat(state, 1, duplicate, 'discard');
  assert.equal(rummyDiscardRestriction(state, 1, first), 'cannot_return_eaten_card');
  unlockMatchingRummyEat(state, 1, duplicate, 'stock');
  assert.equal(rummyDiscardRestriction(state, 1, first), null);
  forgetRummyDiscards(state, 1, [first.id]);
  assert.deepEqual(state.eatenCards[1], []);
});

test('feeding the seat below is blocked by rank until that seat discards any card of the rank', () => {
  const cards = new Map(createRummyDeck().map(card => [card.id, card]));
  const eaten = cards.get('d0:spades:6');
  const sameFace = cards.get('d1:spades:6');
  const otherSuit = cards.get('d0:hearts:6');
  const otherRank = cards.get('d0:hearts:7');
  const state = {
    players: [1, 2, 3],
    hands: { 1: [sameFace, otherSuit, otherRank], 2: [eaten], 3: [] },
  };
  rememberRummyEat(state, 2, eaten);
  assert.equal(rummyDiscardRestriction(state, 1, sameFace), 'cannot_feed_below');
  assert.equal(rummyDiscardRestriction(state, 1, otherSuit), 'cannot_feed_below');
  assert.equal(rummyDiscardRestriction(state, 1, otherRank), null);

  clearFeedRankOnDiscard(state, 2, otherSuit);
  assert.equal(rummyDiscardRestriction(state, 1, sameFace), null);
  assert.equal(rummyDiscardRestriction(state, 1, otherSuit), null);

  // A later eat of the same rank re-arms the block for the seat above.
  rememberRummyEat(state, 2, eaten);
  assert.equal(rummyDiscardRestriction(state, 1, sameFace), 'cannot_feed_below');
});

test('a restricted card is permitted only when no legal single or pair exists', () => {
  const cards = new Map(createRummyDeck().map(card => [card.id, card]));
  const first = cards.get('d0:spades:A'), duplicate = cards.get('d1:spades:A');
  const free = cards.get('d0:hearts:2');
  const state = { players: [1, 2, 3], hands: { 1: [first, free], 2: [], 3: [] } };
  rememberRummyEat(state, 1, first);
  assert.equal(rummyDiscardRestriction(state, 1, first), 'cannot_return_eaten_card');
  state.hands[1] = [first];
  assert.equal(rummyDiscardRestriction(state, 1, first), null);
  state.hands[1] = [first, duplicate];
  rememberRummyEat(state, 1, duplicate);
  assert.equal(rummyDiscardRestriction(state, 1, first), null);
});
