import test from 'node:test';
import assert from 'node:assert/strict';
import { createRummyDeck } from '../src/games/myanmar-rummy/cards.js';
import { newRummyRound, drawRummyCard, discardRummyCard, discardRummyPair, viewRummyRound } from '../src/games/myanmar-rummy/engine.js';

const rules = { requirePure: true, allowAllJokers: false, maxJokersPerMeld: 2, allowDiscardDrawn: false, specialDiscardVersion: 1 };
const draw = (state, userId, source = 'stock', discardId) => drawRummyCard(state, { userId, source, discardId, revision: state.revision });
const discard = (state, userId, id) => discardRummyCard(state, { userId, cardId: id, revision: state.revision });
const cardCount = state => [...Object.values(state.hands).flat(), ...state.stock, ...state.discard, ...state.muck, state.lowerIndicator];

test('a matching pair skips the next discard and only the next seat can take one after the rotation', () => {
  let state = newRummyRound({ players: [1, 2, 3], rules, deck: createRummyDeck() });
  // Reallocate the two physical copies without creating or destroying cards.
  const all = [state.stock, ...Object.values(state.hands), state.discard, [state.lowerIndicator]];
  for (const id of ['d0:spades:A', 'd1:spades:A']) {
    if (state.hands[1].some(card => card.id === id)) continue;
    const source = all.find(list => list !== state.hands[1] && list.some(card => card.id === id));
    assert.ok(source && source !== all.at(-1));
    const index = source.findIndex(card => card.id === id);
    const replace = state.hands[1].findIndex(card => !['d0:spades:A', 'd1:spades:A'].includes(card.id));
    [state.hands[1][replace], source[index]] = [source[index], state.hands[1][replace]];
  }
  state = draw(state, 1);
  const pair = ['d0:spades:A', 'd1:spades:A'];
  assert.throws(() => discardRummyPair(state, { userId: 1, cardIds: [pair[0], pair[0]], revision: state.revision }), /invalid_discard_pair/);
  state = discardRummyPair(state, { userId: 1, cardIds: pair, revision: state.revision });
  assert.equal(state.hands[1].length, 12);
  assert.equal(state.turnUserId, 2);
  assert.ok(viewRummyRound(state, 2).pairChoices.every(item => !item.available));
  assert.deepEqual(viewRummyRound(state, 3).pairChoices, []);
  state = draw(state, 2); state = discard(state, 2, state.hands[2].at(-1).id);
  assert.deepEqual(viewRummyRound(state, 3).pairChoices, []);
  assert.throws(() => draw(state, 3, 'discard', pair[0]), /discard_not_available/);
  state = draw(state, 3); state = discard(state, 3, state.hands[3].at(-1).id);
  assert.equal(state.turnUserId, 1);
  state = draw(state, 1);
  assert.equal(state.hands[1].length, 13);
  assert.equal(state.turnUserId, 2);
  assert.equal(state.phase, 'turn_draw');
  // Player 3's last single was offered to player 1, who drew and skipped; it cannot reach player 2.
  assert.equal(viewRummyRound(state, 2).canTakeDiscard, false);
  assert.throws(() => draw(state, 2, 'discard'), /discard_not_available/);
  assert.equal(viewRummyRound(state, 2).pairChoices.filter(item => item.available).length, 2);
  state = draw(state, 2, 'discard', pair[0]);
  assert.equal(state.hands[2].length, 14);
  assert.equal(state.hands[2].at(-1).id, pair[0]);
  assert.throws(() => discard(state, 2, pair[0]), /cannot_return_eaten_card/);
  assert.equal(cardCount(state).length, 108);
  assert.equal(new Set(cardCount(state).map(card => card.id)).size, 108);
});

test('ordinary discards are available only to the next seat including last to first', () => {
  for (const [owner, recipient, wrong] of [[1, 2, 3], [2, 3, 4], [3, 4, 1], [4, 1, 2]]) {
    const state = newRummyRound({ players: [1, 2, 3, 4], rules, deck: createRummyDeck() });
    state.revision = 2;
    state.lastDiscardBy = owner;
    state.discardOwners = [owner];
    state.turnUserId = recipient;
    assert.equal(viewRummyRound(state, recipient).canTakeDiscard, true);
    assert.equal(draw(state, recipient, 'discard').hands[recipient].length, 14);
    state.turnUserId = wrong;
    assert.equal(viewRummyRound(state, wrong).canTakeDiscard, false);
    assert.throws(() => draw(state, wrong, 'discard'), /discard_not_available/);
  }
});

test('a waiting pair is available immediately only when taking it can finish the hand', () => {
  const deck = createRummyDeck();
  const byId = new Map(deck.map(card => [card.id, card]));
  const ids = ['d0:hearts:8', 'd0:hearts:9', 'd0:hearts:10',
    'd0:hearts:6', 'd0:diamonds:6', 'd0:spades:6', 'd1:spades:6',
    'd0:clubs:10', 'd0:diamonds:10', 'd1:clubs:10', 'joker:0', 'd0:hearts:J', 'd0:diamonds:K'];
  const pair = ['d0:spades:J', 'd1:spades:J'];
  const state = newRummyRound({ players: [1, 2, 3], rules, deck });
  state.turnUserId = 2;
  state.hands[2] = ids.map(id => byId.get(id));
  state.discard = pair.map(id => byId.get(id));
  state.discardOwners = [1, 1];
  state.lastDiscardBy = null;
  state.pairDiscards = [{ owner: 1, recipient: 2, ids: pair, ready: false }];
  const choices = viewRummyRound(state, 2).pairChoices;
  assert.equal(choices.length, 2);
  assert.ok(choices.every(item => item.available && item.winningOnly));
  const wonCard = draw(state, 2, 'discard', pair[0]);
  assert.equal(wonCard.hands[2].at(-1).id, pair[0]);
  state.hands[2] = state.hands[2].map(card => card.id === 'd0:hearts:9' ? byId.get('d0:clubs:2') : card);
  assert.ok(viewRummyRound(state, 2).pairChoices.every(item => !item.available));
  assert.throws(() => draw(state, 2, 'discard', pair[0]), /discard_not_available/);
});

test('server permits a restricted discard only when no ordinary single or pair is available', () => {
  let state = newRummyRound({ players: [1, 2, 3], rules, deck: createRummyDeck() });
  state = draw(state, 1);
  const ids = state.hands[1].map(card => card.id);
  state.eatenCards = { 1: ids.slice(0, -1).map(id => ({ id, locked: true })) };
  assert.throws(() => discard(state, 1, ids[0]), /cannot_return_eaten_card/);
  state.eatenCards[1].push({ id: ids.at(-1), locked: true });
  const next = discard(state, 1, ids[0]);
  assert.equal(next.hands[1].length, 13);
  assert.equal(next.turnUserId, 2);
  assert.equal(cardCount(next).length, 108);
});

test('pair discard with an empty stock still passes the turn for recycle', () => {
  let state = newRummyRound({ players: [1, 2, 3], rules, deck: createRummyDeck() });
  const all = [state.stock, ...Object.values(state.hands), state.discard, [state.lowerIndicator]];
  for (const id of ['d0:hearts:K', 'd1:hearts:K']) {
    if (state.hands[1].some(card => card.id === id)) continue;
    const source = all.find(list => list !== state.hands[1] && list.some(card => card.id === id));
    assert.ok(source && source !== all.at(-1));
    const index = source.findIndex(card => card.id === id);
    const replace = state.hands[1].findIndex(card => !['d0:hearts:K', 'd1:hearts:K'].includes(card.id));
    [state.hands[1][replace], source[index]] = [source[index], state.hands[1][replace]];
  }
  state.discard.push(...state.stock.splice(0, state.stock.length - 1));
  state = draw(state, 1);
  assert.equal(state.stock.length, 0);
  const pair = ['d0:hearts:K', 'd1:hearts:K'];
  state = discardRummyPair(state, { userId: 1, cardIds: pair, revision: state.revision });
  assert.equal(state.phase, 'turn_draw');
  assert.equal(state.turnUserId, 2);
  assert.equal(state.hands[1].length, 12);
  assert.equal(cardCount(state).length, 108);
  const next = draw(state, 2);
  assert.equal(next.phase, 'turn_discard');
  assert.ok(next.stock.length > 0);
  assert.equal(next.stockRecycles, 1);
});
