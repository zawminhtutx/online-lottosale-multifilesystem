import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRummyDeck, dealRummyRound, sameRummyFace, shuffleRummyDeck } from '../src/games/myanmar-rummy/cards.js';
import { findCompleteRummyHand, rummyMeldInterpretations, suggestRummyDeclaration, validateRummyDeclaration } from '../src/games/myanmar-rummy/melds.js';
import { DEFAULT_LONE_CARDS, countIndicatorLoneUnits, countLoneCardUnits, isLoneCard, settleLoneCardUnits, validateLoneCardRate, validateLoneCardSelection } from '../src/games/myanmar-rummy/lone-cards.js';
import { noWinnerFee, wrongShowCompensation, wrongShowGameFee } from '../src/games/myanmar-rummy/compensation.js';
import { previewWinnerSettlement, previewWrongShowSettlement } from '../src/games/myanmar-rummy/settlement-preview.js';

const rules = { requirePure: true, allowAllJokers: false, maxJokersPerMeld: 2 };
const card = (rank, suit, copy = 0) => `d${copy}:${suit}:${rank}`;
const c = (rank) => card(rank, 'clubs');
test('matching faces distinguish suits, ranks and physical cards', () => {
  const deck = new Map(createRummyDeck().map(value => [value.id, value]));
  assert.equal(sameRummyFace(deck.get('d0:spades:A'), deck.get('d1:spades:A')), true);
  assert.equal(sameRummyFace(deck.get('d0:spades:A'), deck.get('d0:hearts:A')), false);
  assert.equal(sameRummyFace(deck.get('d0:spades:A'), deck.get('d1:spades:2')), false);
  assert.equal(sameRummyFace(deck.get('joker:0'), deck.get('joker:1')), false);
  assert.equal(sameRummyFace(null, deck.get('d0:spades:A')), false);
});
const d = (rank) => card(rank, 'diamonds');
const h = (rank) => card(rank, 'hearts');
const s = (rank) => card(rank, 'spades');

test('winner receives each opponent game fee and lone units are settled separately', () => {
  const players = [{ userId: 1, units: 2 }, { userId: 2, units: 1 }, { userId: 3, units: 0 }];
  const result = previewWinnerSettlement({ players, winnerId: 1, gameFee: 10, loneRate: 1, hadWrongShow: false });
  assert.deepEqual(result.gameFeeTransfers, [{ from: 2, to: 1, points: 10 }, { from: 3, to: 1, points: 10 }]);
  assert.deepEqual(result.balances.map((row) => row.delta), [23, -10, -13]);
  assert.equal(result.balances.reduce((sum, row) => sum + row.delta, 0), 0);
  assert.throws(() => previewWinnerSettlement({ players, winnerId: 1, gameFee: 10, loneRate: 1, hadWrongShow: true }), /Wrong-show/);
});

test('no-winner fee is five percent of each stake rounded up', () => {
  assert.deepEqual(noWinnerFee(0), { fee: 0, remainder: 0 });
  assert.deepEqual(noWinnerFee(10), { fee: 1, remainder: 9 });
  assert.deepEqual(noWinnerFee(100), { fee: 5, remainder: 95 });
  assert.deepEqual(noWinnerFee(101), { fee: 6, remainder: 95 });
  assert.throws(() => noWinnerFee(-1), RangeError);
});

test('လုံးဖဲ pairs count three, singles one, and joker pairs require matching colors', () => {
  const acePair = [s('A'), card('A', 'spades', 1)];
  const sevenPair = [d('7'), card('7', 'diamonds', 1)];
  assert.equal(countLoneCardUnits(acePair, DEFAULT_LONE_CARDS), 3);
  assert.equal(countLoneCardUnits([...acePair, d('7')], DEFAULT_LONE_CARDS), 4);
  assert.equal(countLoneCardUnits([...acePair, ...sevenPair], DEFAULT_LONE_CARDS), 6);
  assert.equal(countLoneCardUnits(['joker:0', 'joker:1'], DEFAULT_LONE_CARDS), 3);
  assert.equal(countLoneCardUnits(['joker:0', 'joker:2'], DEFAULT_LONE_CARDS), 2);
  assert.equal(countLoneCardUnits(['joker:0', 'joker:1', 'joker:2', 'joker:3'], DEFAULT_LONE_CARDS), 6);
  assert.throws(() => countLoneCardUnits([s('A'), s('A')], DEFAULT_LONE_CARDS), RangeError);
});

test('exposed upper and lower indicators add lone units without double-counting one physical card', () => {
  const byId = new Map(createRummyDeck().map((item) => [item.id, item]));
  const upper = byId.get(s('7'));
  const lower = byId.get(h('9'));
  assert.equal(countIndicatorLoneUnits([card('7', 'spades', 1)], upper, lower), 1);
  assert.equal(countIndicatorLoneUnits([card('9', 'hearts', 1)], upper, lower), 1);
  assert.equal(countIndicatorLoneUnits([card('7', 'spades', 1), card('9', 'hearts', 1)], upper, lower), 3);
  assert.equal(countIndicatorLoneUnits([s('7'), card('7', 'spades', 1), card('9', 'hearts', 1)], upper, lower), 4);
  assert.equal(countIndicatorLoneUnits([s('7')], upper, byId.get(card('7', 'spades', 1))), 1);
  assert.equal(countIndicatorLoneUnits(['joker:1'], byId.get('joker:0'), lower), 1);
  assert.equal(countIndicatorLoneUnits(['joker:2'], byId.get('joker:0'), lower), 0);
  assert.equal(countIndicatorLoneUnits([s('A')], byId.get(card('A', 'spades', 1)), lower) + countLoneCardUnits([s('A')], DEFAULT_LONE_CARDS), 2);
  assert.throws(() => countIndicatorLoneUnits([s('7'), s('7')], upper, lower), RangeError);
});

test('wrong show adds game fee per opponent and settles လုံးဖဲ differences separately', () => {
  const result = previewWrongShowSettlement({ offenderId: 1, gameFee: 10, loneRate: 1,
    players: [{ userId: 1, units: 2 }, { userId: 2, units: 1 }, { userId: 3, units: 0 }] });
  assert.equal(result.gameFeeTransfers.length, 2);
  assert.deepEqual(result.balances.map((row) => row.delta), [-17, 10, 7]);
  assert.equal(result.balances.reduce((sum, row) => sum + row.delta, 0), 0);
  assert.throws(() => previewWrongShowSettlement({ offenderId: 4, players: [{ userId: 1, units: 0 }], gameFee: 10, loneRate: 1 }), RangeError);
});

test('လုံးဖဲ settles differences pairwise, with equal counts cancelling', () => {
  const players = [{ userId: 1, units: 1 }, { userId: 2, units: 1 }, { userId: 3, units: 3 }];
  const result = settleLoneCardUnits(players, 5);
  assert.deepEqual(result.transfers, [{ from: 1, to: 3, points: 10 }, { from: 2, to: 3, points: 10 }]);
  assert.deepEqual(result.balances.map((row) => row.delta), [-10, -10, 20]);
  assert.equal(result.balances.reduce((total, row) => total + row.delta, 0), 0);
  assert.throws(() => settleLoneCardUnits(players, Number.MAX_SAFE_INTEGER), RangeError);
  assert.throws(() => settleLoneCardUnits([players[0], players[0], players[1]], 1), RangeError);
});

test('လုံးဖဲ per-unit rate is a room value within the admin ceiling', () => {
  assert.equal(validateLoneCardRate(100, { maxPoints: 500 }), 100);
  assert.throws(() => validateLoneCardRate(501, { maxPoints: 500 }));
  assert.throws(() => validateLoneCardRate(-1, { maxPoints: 500 }));
  assert.throws(() => validateLoneCardRate(100));
});

test('wrong show computes compensation for each eligible other player without wallet mutation', () => {
  const result = wrongShowCompensation({ offenderId: 10, recipientIds: [11, 12, 13], pointsPerRecipient: 80 });
  assert.equal(result.total, 240);
  assert.deepEqual(result.transfers.map((row) => row.to), [11, 12, 13]);
  assert.ok(result.transfers.every((row) => row.from === 10 && row.points === 80));
  assert.throws(() => wrongShowCompensation({ offenderId: 10, recipientIds: [11, 11], pointsPerRecipient: 80 }), RangeError);
  assert.throws(() => wrongShowCompensation({ offenderId: 10, recipientIds: [10], pointsPerRecipient: 80 }), RangeError);
  assert.throws(() => wrongShowCompensation({ offenderId: 10, recipientIds: [11], pointsPerRecipient: undefined }), RangeError);
  const fee = wrongShowGameFee({ offenderId: 10, recipientIds: [11], gameFee: 10 });
  assert.deepEqual(fee.transfers, [{ from: 10, to: 11, points: 10 }]);
  assert.equal(wrongShowGameFee({ offenderId: 10, recipientIds: [11, 12], gameFee: 10 }).total, 20);
});

test('room လုံးဖဲ selection follows admin policy and recognizes both deck copies', () => {
  const allowedFaces = [{ rank: '7', suit: 'diamonds' }, { rank: 'A', suit: 'spades' }];
  const policy = { allowedFaces, allowJokers: true };
  const selected = validateLoneCardSelection(DEFAULT_LONE_CARDS, policy);
  const deck = createRummyDeck();
  assert.equal(deck.filter((item) => isLoneCard(item, selected)).length, 8);
  assert.equal(isLoneCard(deck.find((item) => item.id === card('7', 'diamonds', 1)), selected), true);
  assert.equal(isLoneCard(deck.find((item) => item.id === s('2')), selected), false);
  assert.throws(() => validateLoneCardSelection({ faces: [{ rank: '2', suit: 'spades' }], includeJokers: false }, policy), RangeError);
  assert.throws(() => validateLoneCardSelection({ faces: [], includeJokers: true }, { ...policy, allowJokers: false }), RangeError);
  assert.throws(() => validateLoneCardSelection({ faces: [allowedFaces[0], allowedFaces[0]], includeJokers: false }, policy));
});

test('108 unique cards deal 13 to three through six players', () => {
  const deck = createRummyDeck();
  assert.equal(deck.length, 108);
  assert.equal(new Set(deck.map((item) => item.id)).size, 108);
  assert.equal(deck.filter((item) => item.joker).length, 4);
  assert.equal(deck.filter((item) => item.joker && item.color === 'red').length, 2);
  assert.equal(deck.filter((item) => item.joker && item.color === 'black').length, 2);
  for (const count of [3, 4, 5, 6]) {
    const round = dealRummyRound(count, shuffleRummyDeck(deck));
    assert.ok(round.hands.every((hand) => hand.length === 13));
    assert.equal(round.discard.length, 1);
    assert.equal(round.stock.length, 108 - 13 * count - 2);
    assert.equal(new Set([...round.hands.flat(), ...round.stock, ...round.discard, round.lowerIndicator].map((item) => item.id)).size, 108);
  }
  assert.throws(() => dealRummyRound(2, deck), RangeError);
  assert.throws(() => dealRummyRound(7, deck), RangeError);
  assert.throws(() => dealRummyRound(3, [...deck.slice(1), deck[1]]), RangeError);
  const forged = deck.map((item) => item.id === 'joker:0' ? { ...item, color: 'black' } : item);
  assert.throws(() => dealRummyRound(3, forged), RangeError);
});

test('runs support both ace ends and reject wrapping or mixed suits', () => {
  assert.ok(rummyMeldInterpretations([s('A'), s('2'), s('3')], rules).some((m) => m.type === 'run' && m.pure));
  assert.ok(rummyMeldInterpretations([s('Q'), s('K'), s('A')], rules).some((m) => m.type === 'run'));
  assert.equal(rummyMeldInterpretations([s('K'), s('A'), s('2')], rules).length, 0);
  assert.equal(rummyMeldInterpretations([s('4'), h('5'), s('6')], rules).length, 0);
});

test('same-rank sets can use both physical copies of a suit', () => {
  assert.ok(rummyMeldInterpretations([s('7'), h('7'), d('7')], rules).some((m) => m.type === 'set'));
  assert.ok(rummyMeldInterpretations([s('7'), card('7', 'spades', 1), d('7')], rules).some((m) => m.type === 'set'));
  assert.equal(rummyMeldInterpretations([s('7'), s('7'), d('7')], rules).length, 0);
  assert.equal(rummyMeldInterpretations([s('7'), card('7', 'spades', 1), s('8')], rules).length, 0);
});

test('the pictured hand wins with duplicate suits from separate decks', () => {
  const groups = [[h('8'), h('9'), h('10')],
    [h('6'), d('6'), s('6'), card('6', 'spades', 1)],
    [c('10'), d('10'), card('10', 'clubs', 1)],
    ['joker:0', h('J'), s('J')]];
  const hand = groups.flat();
  const discard = d('K');
  assert.equal(validateRummyDeclaration({ handIds: [...hand, discard], discardId: discard, groups, rules }).status, 'valid');
  assert.equal(findCompleteRummyHand(hand, rules).status, 'found');
  assert.equal(suggestRummyDeclaration([...hand, discard], rules).status, 'found');
});

test('minPureRuns=2 rejects a hand with only one pure sequence', () => {
  // One pure run + set + impure run + impure run → valid at minPureRuns=1, wrong at 2.
  const onePure = [[c('3'), c('4'), c('5')], [d('8'), h('8'), s('8')],
    [h('9'), h('10'), 'joker:1'], [s('4'), s('5'), 'joker:0', s('7')]];
  const discardId = d('A');
  const oneIds = [...onePure.flat(), discardId];
  assert.equal(validateRummyDeclaration({ handIds: oneIds, discardId, groups: onePure, rules }).status, 'valid');
  assert.equal(validateRummyDeclaration({
    handIds: oneIds, discardId, groups: onePure, rules: { ...rules, minPureRuns: 2 },
  }).status, 'wrong_show');
  const twoPure = [[c('3'), c('4'), c('5')], [d('8'), h('8'), s('8')],
    [h('9'), h('10'), h('J')], [s('4'), s('5'), s('6'), s('7')]];
  const twoIds = [...twoPure.flat(), discardId];
  assert.equal(validateRummyDeclaration({
    handIds: twoIds, discardId, groups: twoPure, rules: { ...rules, minPureRuns: 2 },
  }).status, 'valid');
});

test('maxJokersPerMeld=1 rejects a two-joker meld', () => {
  const groups = [[c('3'), c('4'), c('5')], [d('8'), h('8'), s('8')],
    [h('9'), h('10'), h('J')], [s('4'), 'joker:0', 'joker:1', s('7')]];
  const discardId = d('A');
  assert.equal(validateRummyDeclaration({
    handIds: [...groups.flat(), discardId], discardId, groups, rules: { ...rules, maxJokersPerMeld: 1 },
  }).status, 'wrong_show');
});

test('declaration validates exact owned cards, pure sequences and joker conflicts across groups', () => {
  const groups = [[c('3'), c('4'), c('5')], [d('8'), h('8'), s('8')],
    [h('9'), h('10'), h('J')], [s('4'), s('5'), 'joker:0', s('7')]];
  const discardId = d('A');
  const handIds = [...groups.flat(), discardId];
  assert.equal(validateRummyDeclaration({ handIds, discardId, groups, rules }).status, 'valid');
  const forged = [...groups.slice(0, 3), [s('4'), s('5'), 'joker:0', card('7', 'spades', 1)]];
  assert.equal(validateRummyDeclaration({ handIds, discardId, groups: forged, rules }).status, 'malformed');
  const conflictGroups = [[s('2'), s('3'), s('4'), s('5'), 'joker:0'],
    [s('A'), d('A'), h('A'), c('A')], [s('6'), d('6'), h('6'), c('6')]];
  // Either possible joker face (A♠ or 6♠) is used naturally in another meld.
  const conflictHand = [...conflictGroups.flat(), d('K')];
  assert.equal(validateRummyDeclaration({ handIds: conflictHand, discardId: d('K'), groups: conflictGroups, rules }).status, 'wrong_show');
  const twoSpades = [[s('A'), s('3'), 'joker:1'], [card('2', 'spades', 1), d('2'), h('2')],
    [c('5'), c('6'), c('7')], [h('8'), h('9'), h('10'), h('J')]];
  assert.equal(validateRummyDeclaration({ handIds: [...twoSpades.flat(), d('K')], discardId: d('K'), groups: twoSpades, rules }).status, 'wrong_show');
  const duplicate = [...groups[0], ...groups[0]];
  assert.equal(rummyMeldInterpretations(duplicate, rules).length, 0);
  assert.throws(() => rummyMeldInterpretations(groups[0], {}), RangeError);
});

test('suggestion returns only a verified declaration and reports exhausted search separately', () => {
  const hand = [c('3'), c('4'), c('5'), d('8'), h('8'), s('8'), h('9'), h('10'), h('J'),
    s('4'), s('5'), 'joker:0', s('7'), d('A')];
  const result = suggestRummyDeclaration(hand, rules);
  assert.equal(result.status, 'found');
  assert.equal(validateRummyDeclaration({ handIds: hand, discardId: result.discardId, groups: result.groups, rules }).status, 'valid');
  assert.equal(suggestRummyDeclaration(hand, rules, { maxStates: 1 }).status, 'search_limit');
  assert.throws(() => suggestRummyDeclaration([...hand.slice(0, 13), hand[0]], rules), RangeError);
});

test('complete thirteen-card hands are recognized with and without a joker', () => {
  const hand = [c('3'), c('4'), c('5'), d('8'), h('8'), s('8'), h('9'), h('10'), h('J'),
    s('4'), s('5'), 'joker:0', s('7')];
  assert.equal(findCompleteRummyHand(hand, rules).status, 'found');
  assert.equal(findCompleteRummyHand(hand.map(id => id === 'joker:0' ? s('6') : id), rules).status, 'found');
  assert.equal(findCompleteRummyHand(hand.map(id => id === 'joker:0' ? d('K') : id), rules).status, 'not_found');
});
