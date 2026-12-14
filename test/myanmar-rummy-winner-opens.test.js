import test from 'node:test';
import assert from 'node:assert/strict';
import { newRummyRound } from '../src/games/myanmar-rummy/engine.js';
import { createRummyDeck } from '../src/games/myanmar-rummy/cards.js';

const rules = {
  requirePure: true, allowAllJokers: false, maxJokersPerMeld: 1,
  allowDiscardDrawn: true, specialDiscardVersion: 1,
};

test('seat order rotated so previous winner opens the next deal', () => {
  const seated = [10, 20, 30];
  const winnerId = 20;
  const at = seated.indexOf(winnerId);
  const players = [...seated.slice(at), ...seated.slice(0, at)];
  const state = newRummyRound({ players, rules, deck: createRummyDeck() });
  assert.deepEqual(state.players, [20, 30, 10]);
  assert.equal(state.turnUserId, 20);
  assert.equal(state.revision, 0);
});
