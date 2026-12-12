import test from 'node:test';
import assert from 'node:assert/strict';
import { rummyBotCount, chooseRummyBotAction } from '../src/games/myanmar-rummy/bot-policy.js';
import { newRummyRound, drawRummyCard, discardRummyCard, declareRummy } from '../src/games/myanmar-rummy/engine.js';
import { createRummyDeck } from '../src/games/myanmar-rummy/cards.js';

test('public room bots fill four seats as humans join', () => {
  assert.deepEqual([0, 1, 2, 3, 4].map(humans => rummyBotCount({ humans, seats: 4, isPublic: true })), [0, 3, 2, 1, 0]);
  assert.equal(rummyBotCount({ humans: 1, seats: 3, isPublic: true }), 2);
  assert.equal(rummyBotCount({ humans: 1, seats: 5, isPublic: false }), 0);
});

test('bot choices follow the round engine and preserve cards', () => {
  const rules = { requirePure: true, allowAllJokers: false, maxJokersPerMeld: 2, allowDiscardDrawn: false };
  const state = newRummyRound({ players: [1, 2, 3, 4], rules });
  const draw = chooseRummyBotAction(state, 1);
  const next = drawRummyCard(state, { userId: 1, source: draw.source, revision: state.revision });
  const action = chooseRummyBotAction(next, 1);
  const after = action.type === 'declare'
    ? declareRummy(next, { userId: 1, ...action, revision: next.revision })
    : discardRummyCard(next, { userId: 1, cardId: action.cardId, revision: next.revision });
  assert.equal(after.hands[1].length, 13);
  assert.notEqual(after.phase, 'turn_discard');
});

test('bot keeps jokers and completed melds instead of discarding the drawn joker', () => {
  const cards = new Map(createRummyDeck().map(card => [card.id, card]));
  const ids = ['d0:clubs:3','d0:clubs:4','d0:clubs:5','d0:diamonds:8','d0:hearts:8','d0:spades:8',
    'd0:clubs:9','d0:clubs:10','d0:clubs:J','d0:hearts:2','d0:spades:4','d0:diamonds:6','d0:hearts:K','joker:0'];
  const state = { turnUserId: 1, active: [1], phase: 'turn_discard', hands: { 1: ids.map(id => cards.get(id)) },
    rules: { requirePure: true, allowAllJokers: false, maxJokersPerMeld: 2, allowDiscardDrawn: true }, lastDraw: { id: 'joker:0', source: 'stock' } };
  const action = chooseRummyBotAction(state, 1);
  assert.equal(action.type, 'discard');
  assert.notEqual(action.cardId, 'joker:0');
  assert.ok(!ids.slice(0, 9).includes(action.cardId));
});

test('bot takes a useful visible discard but leaves unrelated cards', () => {
  const cards = new Map(createRummyDeck().map(card => [card.id, card]));
  const ids = ['d0:clubs:3','d0:clubs:4','d0:diamonds:8','d0:hearts:8','d0:spades:9','d0:clubs:10',
    'd0:hearts:2','d0:spades:4','d0:diamonds:6','d0:hearts:K','d0:clubs:A','d0:diamonds:Q','d0:spades:2'];
  const state = { players: [1, 2, 3], revision: 2, turnUserId: 1, active: [1, 2, 3], phase: 'turn_draw',
    hands: { 1: ids.map(id => cards.get(id)) }, discard: [cards.get('d0:clubs:5')], lastDiscardBy: 3,
    rules: { requirePure: true, allowAllJokers: false, maxJokersPerMeld: 2, allowDiscardDrawn: false } };
  assert.equal(chooseRummyBotAction(state, 1).source, 'discard');
  state.discard = [cards.get('joker:0')];
  assert.equal(chooseRummyBotAction(state, 1).source, 'discard');
  state.lastDiscardBy = null;
  assert.equal(chooseRummyBotAction(state, 1).source, 'stock');
});
