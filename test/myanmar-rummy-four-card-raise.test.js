import test from 'node:test';
import assert from 'node:assert/strict';
import { createRummyDeck } from '../src/games/myanmar-rummy/cards.js';
import {
  canTakeRummyDiscard, drawRummyCard, isFourCardRaiseTake, newRummyRound, viewRummyRound,
} from '../src/games/myanmar-rummy/engine.js';

const rules = {
  requirePure: true, allowAllJokers: false, maxJokersPerMeld: 2,
  allowDiscardDrawn: false, specialDiscardVersion: 1,
};

test('လေးချပ်မြှောက် discard is win-only for the next seat', () => {
  const deck = createRummyDeck();
  const byId = new Map(deck.map((card) => [card.id, card]));
  // Three 7s already in hand → eating another 7 would make four of a rank.
  const handIds = [
    'd0:hearts:7', 'd0:diamonds:7', 'd0:clubs:7',
    'd0:hearts:2', 'd0:diamonds:2', 'd0:clubs:2',
    'd0:spades:3', 'd0:hearts:3', 'd0:diamonds:3',
    'd0:clubs:4', 'd0:spades:4', 'd0:hearts:5', 'd0:diamonds:5',
  ];
  const discard7 = byId.get('d0:spades:7');
  const state = newRummyRound({ players: [1, 2, 3], rules, deck });
  state.revision = 3;
  state.phase = 'turn_draw';
  state.turnUserId = 2;
  state.lastDiscardBy = 1;
  state.hands[2] = handIds.map((id) => byId.get(id));
  state.discard = [discard7];
  state.discardOwners = [1];

  assert.equal(isFourCardRaiseTake(state, 2, discard7), true);
  assert.equal(canTakeRummyDiscard(state, 2), false);
  assert.equal(viewRummyRound(state, 2).fourCardRaiseWinOnly, true);
  assert.throws(
    () => drawRummyCard(state, { userId: 2, source: 'discard', revision: state.revision }),
    /four_card_raise_win_only/,
  );
});

test('ordinary discard still edible when it would not make four of a rank', () => {
  const deck = createRummyDeck();
  const byId = new Map(deck.map((card) => [card.id, card]));
  const handIds = [
    'd0:hearts:7', 'd0:diamonds:7',
    'd0:hearts:2', 'd0:diamonds:2', 'd0:clubs:2',
    'd0:spades:3', 'd0:hearts:3', 'd0:diamonds:3',
    'd0:clubs:4', 'd0:spades:4', 'd0:hearts:5', 'd0:diamonds:5', 'd0:clubs:5',
  ];
  const discard7 = byId.get('d0:spades:7');
  const state = newRummyRound({ players: [1, 2, 3], rules, deck });
  state.revision = 3;
  state.phase = 'turn_draw';
  state.turnUserId = 2;
  state.lastDiscardBy = 1;
  state.hands[2] = handIds.map((id) => byId.get(id));
  state.discard = [discard7];
  state.discardOwners = [1];

  assert.equal(isFourCardRaiseTake(state, 2, discard7), false);
  assert.equal(canTakeRummyDiscard(state, 2), true);
  assert.equal(viewRummyRound(state, 2).fourCardRaiseWinOnly, false);
});

test('pair four-card raise stays blocked after ready unless it wins', () => {
  const deck = createRummyDeck();
  const byId = new Map(deck.map((card) => [card.id, card]));
  const handIds = [
    'd0:hearts:J', 'd0:diamonds:J', 'd0:clubs:J',
    'd0:hearts:2', 'd0:diamonds:2', 'd0:clubs:2',
    'd0:spades:3', 'd0:hearts:3', 'd0:diamonds:3',
    'd0:clubs:4', 'd0:spades:4', 'd0:hearts:5',
  ];
  const pair = ['d0:spades:J', 'd1:spades:J'];
  const state = newRummyRound({ players: [1, 2, 3], rules, deck });
  state.turnUserId = 2;
  state.hands[2] = handIds.map((id) => byId.get(id));
  state.discard = pair.map((id) => byId.get(id));
  state.discardOwners = [1, 1];
  state.lastDiscardBy = null;
  state.pairDiscards = [{ owner: 1, recipient: 2, ids: pair, ready: true }];

  const choices = viewRummyRound(state, 2).pairChoices;
  assert.equal(choices.length, 2);
  assert.ok(choices.every((item) => item.fourCardRaise === true));
  assert.ok(choices.every((item) => item.winningOnly === true));
  assert.ok(choices.every((item) => item.available === false));
});
