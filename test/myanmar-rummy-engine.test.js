import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRummyDeck } from '../src/games/myanmar-rummy/cards.js';
import { newRummyRound, drawRummyCard, discardRummyCard, declareRummy, playRummyDiscard, advanceRummyTimeout, viewRummyRound } from '../src/games/myanmar-rummy/engine.js';
import { rememberRummyEat } from '../src/games/myanmar-rummy/discard-rules.js';

const rules = { requirePure: true, allowAllJokers: false, maxJokersPerMeld: 2, allowDiscardDrawn: true };
const create = () => newRummyRound({ players: [1, 2, 3], rules, turnMs: 10000, deck: createRummyDeck(), now: 1000 });
const allCards = (state) => [...Object.values(state.hands).flat(), ...state.stock, ...state.discard, ...state.muck,
  ...(state.foldedCards ?? []), state.lowerIndicator];

test('public discards stay by their owner and a taken discard disappears', () => {
  let state = create();
  state = drawRummyCard(state, { userId: 1, source: 'stock', revision: state.revision });
  const first = state.hands[1][0].id;
  state = discardRummyCard(state, { userId: 1, cardId: first, revision: state.revision });
  state = drawRummyCard(state, { userId: 2, source: 'stock', revision: state.revision });
  const second = state.hands[2][0].id;
  state = discardRummyCard(state, { userId: 2, cardId: second, revision: state.revision });
  assert.equal(viewRummyRound(state, 3).playerDiscards[1].id, first);
  assert.equal(viewRummyRound(state, 3).playerDiscards[2].id, second);
  assert.deepEqual(viewRummyRound(state, 3).discardEvents.map(event => [event.userId, event.card.id, event.revision]), [[1, first, 2], [2, second, 4]]);
  state = drawRummyCard(state, { userId: 3, source: 'discard', revision: state.revision });
  assert.equal(viewRummyRound(state, 3).playerDiscards[1].id, first);
  assert.equal(viewRummyRound(state, 3).playerDiscards[2], undefined);
  assert.equal(viewRummyRound(state, 3).discardEvents.length, 2);
  assert.equal(viewRummyRound(state, 3).hasPlayerDiscard, false);
});

test('draw and discard enforce turn and revision without a turn deadline', () => {
  const state = create();
  assert.equal(state.stock.length, 67);
  assert.throws(() => drawRummyCard(state, { userId: 2, source: 'stock', revision: 0, now: 2000 }), /invalid_turn/);
  assert.equal(state.deadlineMs, null);
  const afterDraw = drawRummyCard(state, { userId: 1, source: 'stock', revision: 0, now: 1100000 });
  assert.equal(state.hands[1].length, 13);
  assert.equal(afterDraw.hands[1].length, 14);
  assert.equal(afterDraw.deadlineMs, null);
  assert.throws(() => discardRummyCard(afterDraw, { userId: 1, cardId: afterDraw.hands[1][0].id, revision: 0, now: 3000 }), /stale_revision/);
  assert.throws(() => discardRummyCard(afterDraw, { userId: 1, cardId: afterDraw.hands[2][0].id, revision: 1, now: 3000 }), /card_not_owned/);
  const next = discardRummyCard(afterDraw, { userId: 1, cardId: afterDraw.hands[1][0].id, revision: 1, now: 300000 });
  assert.equal(next.turnUserId, 2);
  assert.equal(next.phase, 'turn_draw');
  assert.equal(next.hands[1].length, 13);
  assert.equal(allCards(next).length, 108);
  assert.equal(new Set(allCards(next).map((card) => card.id)).size, 108);
  const view = viewRummyRound(next, 2, 4000);
  assert.equal(view.myHand.length, 13);
  assert.equal('hands' in view, false);
  assert.equal('stock' in view, false);
  assert.equal('muck' in view, false);
  assert.throws(() => viewRummyRound(next, 99), /not_a_participant/);
});

test('discard pile draw exposes only the current top and cannot duplicate a card', () => {
  const state = create();
  const top = state.discard.at(-1).id;
  const drawn = drawRummyCard(state, { userId: 1, source: 'discard', revision: 0, now: 2000 });
  assert.equal(drawn.hands[1].at(-1).id, top);
  assert.equal(viewRummyRound(drawn, 2).discardTop, null);
  assert.equal(new Set(allCards(drawn).map((card) => card.id)).size, 108);
});

test('opening player may take the upper card; the next player may take the latest discard', () => {
  const state = create();
  const firstDraw = drawRummyCard(state, { userId: 1, source: 'discard', revision: 0, now: 2000 });
  assert.equal(firstDraw.hands[1].at(-1).id, state.upperIndicator.id);
  assert.equal(viewRummyRound(firstDraw, 2).indicators.upper.id, state.upperIndicator.id);
  assert.equal(viewRummyRound(firstDraw, 2).indicators.lower.id, state.lowerIndicator.id);
  assert.ok(!firstDraw.stock.some((card) => card.id === state.lowerIndicator.id));
  const afterFirst = discardRummyCard(firstDraw, { userId: 1, cardId: firstDraw.hands[1][0].id, revision: 1, now: 2001 });
  const taken = drawRummyCard(afterFirst, { userId: 2, source: 'discard', revision: 2, now: 2002 });
  assert.equal(taken.hands[2].at(-1).id, afterFirst.discard.at(-1).id);
  assert.equal(viewRummyRound(taken, 2).myHand.length, 14);
  assert.equal(viewRummyRound(taken, 2).myHand.at(-1).id, afterFirst.discard.at(-1).id);
  assert.equal(taken.phase, 'turn_discard');
  assert.equal(new Set(allCards(taken).map(card => card.id)).size, 108);
  assert.throws(() => drawRummyCard(afterFirst, { userId: 3, source: 'discard', revision: 2, now: 2002 }), /invalid_turn/);
  const stockInstead = drawRummyCard(state, { userId: 1, source: 'stock', revision: 0, now: 2000 });
  const next = discardRummyCard(stockInstead, { userId: 1, cardId: stockInstead.hands[1][0].id, revision: 1, now: 2001 });
  assert.equal(drawRummyCard(next, { userId: 2, source: 'discard', revision: 2, now: 2002 }).hands[2].at(-1).id, next.discard.at(-1).id);
  assert.equal(drawRummyCard(next, { userId: 2, source: 'stock', revision: 2, now: 2002 }).phase, 'turn_discard');
});

test('malformed declarations are rejected; a genuine wrong show ends the round', () => {
  const drawn = drawRummyCard(create(), { userId: 1, source: 'stock', revision: 0, now: 2000 });
  const ids = drawn.hands[1].map((card) => card.id);
  assert.throws(() => declareRummy(drawn, { userId: 1, discardId: ids[13], groups: [[ids[0]]], revision: 1, now: 3000 }), /malformed_declaration/);
  const wrong = declareRummy(drawn, { userId: 1, discardId: ids[13], groups: [ids.slice(0, 13)], revision: 1, now: 3000 });
  assert.deepEqual(wrong.eliminated, [1]);
  assert.equal(wrong.phase, 'scoring_pending');
  assert.equal(wrong.reason, 'wrong_show');
  assert.equal(wrong.wrongShowBy, 1);
  assert.equal(wrong.turnUserId, null);
  assert.equal(wrong.deadlineMs, null);
  assert.equal(wrong.muck.length, 1);
  assert.equal(allCards(wrong).length, 108);
  assert.equal(viewRummyRound(wrong, 2).discardTop.id, drawn.discard.at(-1).id);
});

test('wrongShowContinues folds the offender and keeps the round alive', () => {
  const base = create();
  base.rules = { ...base.rules, wrongShowContinues: true };
  const drawn = drawRummyCard(base, { userId: 1, source: 'stock', revision: 0, now: 2000 });
  const ids = drawn.hands[1].map((card) => card.id);
  const next = declareRummy(drawn, { userId: 1, discardId: ids[13], groups: [ids.slice(0, 13)], revision: 1, now: 3000 });
  assert.deepEqual(next.eliminated, [1]);
  assert.deepEqual(next.active, [2, 3]);
  assert.equal(next.phase, 'turn_draw');
  assert.equal(next.turnUserId, 2);
  assert.equal(next.reason, null);
  assert.equal(next.muck.length, 0);
  assert.equal(next.foldedCards.length, 1);
  assert.equal(next.wrongShowHistory.length, 1);
  assert.equal(allCards(next).length, 108);
});

test('valid declaration moves the face-down discard to private muck and waits for scoring', () => {
  const state = create();
  const id = (suit, rank) => `d0:${suit}:${rank}`;
  const groups = [
    [id('clubs', '3'), id('clubs', '4'), id('clubs', '5')],
    [id('diamonds', '8'), id('hearts', '8'), id('spades', '8')],
    [id('hearts', '9'), id('hearts', '10'), id('hearts', 'J')],
    [id('spades', '4'), id('spades', '5'), 'joker:0', id('spades', '7')],
  ];
  const discardId = id('diamonds', 'K');
  const all = allCards(state);
  const byId = new Map(all.map((card) => [card.id, card]));
  const owned = [...groups.flat(), discardId];
  const pool = all.filter((card) => !owned.includes(card.id) && card.id !== state.lowerIndicator.id);
  state.hands = { 1: owned.map((key) => byId.get(key)), 2: pool.splice(0, 13), 3: pool.splice(0, 13) };
  state.discard = [pool.shift()];
  state.stock = pool;
  state.phase = 'turn_discard';
  const result = declareRummy(state, { userId: 1, discardId, groups, revision: 0, now: 2000 });
  assert.equal(result.phase, 'scoring_pending');
  assert.equal(result.winnerId, 1);
  assert.equal(result.muck[0].id, discardId);
  assert.equal(allCards(result).length, 108);
  const opponentView = viewRummyRound(result, 2);
  assert.equal('winningGroups' in opponentView, false);
  assert.equal('muck' in opponentView, false);
});

test('a winning throw may discard the eaten card', () => {
  const state = create();
  state.rules = { ...state.rules, specialDiscardVersion: 1 };
  const id = (suit, rank) => `d0:${suit}:${rank}`;
  const groups = [
    [id('clubs', '3'), id('clubs', '4'), id('clubs', '5')],
    [id('diamonds', '8'), id('hearts', '8'), id('spades', '8')],
    [id('hearts', '9'), id('hearts', '10'), id('hearts', 'J')],
    [id('spades', '4'), id('spades', '5'), 'joker:0', id('spades', '7')],
  ];
  const discardId = id('diamonds', 'K');
  const all = allCards(state);
  const byId = new Map(all.map((card) => [card.id, card]));
  const owned = [...groups.flat(), discardId];
  const pool = all.filter((card) => !owned.includes(card.id) && card.id !== state.lowerIndicator.id);
  state.hands = { 1: owned.map((key) => byId.get(key)), 2: pool.splice(0, 13), 3: pool.splice(0, 13) };
  state.discard = [pool.shift()];
  state.stock = pool;
  state.phase = 'turn_discard';
  rememberRummyEat(state, 1, byId.get(discardId));
  assert.throws(() => discardRummyCard(state, { userId: 1, cardId: discardId, revision: 0, now: 2000 }), /cannot_return_eaten_card/);
  const won = playRummyDiscard(state, { userId: 1, cardId: discardId, revision: 0, now: 2000 });
  assert.equal(won.phase, 'scoring_pending');
  assert.equal(won.winnerId, 1);
  assert.equal(won.muck[0].id, discardId);
  const ordinary = create();
  ordinary.rules = { ...ordinary.rules, specialDiscardVersion: 1 };
  const drawn = drawRummyCard(ordinary, { userId: 1, source: 'stock', revision: 0, now: 2000 });
  const eaten = drawn.hands[1][0];
  rememberRummyEat(drawn, 1, eaten);
  assert.throws(() => playRummyDiscard(drawn, { userId: 1, cardId: eaten.id, revision: 1, now: 3000 }), /cannot_return_eaten_card/);
});

test('empty stock recycles the discard under the top card on the next draw', () => {
  const state = create();
  state.discard.push(...state.stock.splice(0, state.stock.length - 1));
  const drawn = drawRummyCard(state, { userId: 1, source: 'stock', revision: 0, now: 2000 });
  assert.equal(drawn.phase, 'turn_discard');
  assert.equal(drawn.stock.length, 0);
  const afterDiscard = discardRummyCard(drawn, { userId: 1, cardId: drawn.hands[1][0].id, revision: 1, now: 2001 });
  assert.equal(afterDiscard.phase, 'turn_draw');
  assert.equal(afterDiscard.turnUserId, 2);
  assert.equal(afterDiscard.stock.length, 0);
  const top = afterDiscard.discard.at(-1).id;
  const recycled = drawRummyCard(afterDiscard, { userId: 2, source: 'stock', revision: afterDiscard.revision, now: 2002 });
  assert.equal(recycled.phase, 'turn_discard');
  assert.ok(recycled.stock.length > 0);
  assert.equal(recycled.stockRecycles, 1);
  assert.equal(recycled.discard.at(-1).id, top);
  assert.equal(allCards(recycled).length, 108);
});

test('stock that cannot recycle ends WIN WIN', () => {
  const state = create();
  // Park every stock card in hands so the 108-card invariant stays, then leave only the top discard.
  const parked = [...state.stock];
  state.stock = [];
  state.hands[3].push(...parked);
  state.discard = [state.discard[0]];
  state.discardOwners = [null];
  const ended = drawRummyCard(state, { userId: 1, source: 'stock', revision: 0, now: 2000 });
  assert.equal(ended.phase, 'scoring_pending');
  assert.equal(ended.reason, 'stock_exhausted');
  assert.equal(allCards(ended).length, 108);
});

test('neither draw nor discard advances automatically with elapsed time', () => {
  const state = create();
  assert.equal(advanceRummyTimeout(state, { revision: 0, now: 9999999 }), state);
  const drawn = drawRummyCard(state, { userId: 1, source: 'stock', revision: 0, now: 9999999 });
  assert.equal(drawn.phase, 'turn_discard');
  assert.equal(drawn.hands[1].length, 14);
  const waiting = advanceRummyTimeout(drawn, { revision: 1, now: 999999, discardPolicy: 'highest_face_value' });
  assert.equal(waiting, drawn);
  assert.equal(waiting.turnUserId, 1);
  assert.equal(waiting.hands[1].length, 14);
  assert.equal(allCards(waiting).length, 108);
  assert.throws(() => advanceRummyTimeout(waiting, { revision: 0, now: 999999, discardPolicy: 'highest_face_value' }), /stale_revision/);
});
