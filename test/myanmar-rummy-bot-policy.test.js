import test from 'node:test';
import assert from 'node:assert/strict';
import { rummyBotCount, chooseRummyBotAction } from '../src/games/myanmar-rummy/bot-policy.js';
import { newRummyRound, drawRummyCard, discardRummyCard, declareRummy } from '../src/games/myanmar-rummy/engine.js';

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
