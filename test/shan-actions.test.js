import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bankerActions, bankerDoEndsHand, playerActions, canBankerDraw, canCatchAtThree, isDo, mustDraw, standsAsDealt } from '../src/services/shan-actions.js';

const h = (...ranks) => ranks.map((rank) => ({ rank, suit: 'clubs' }));

test('players must draw under four and may choose from four through seven', () => {
  assert.deepEqual(playerActions(h('A', '2')), ['draw']);
  assert.deepEqual(playerActions(h('2', '2')), ['draw', 'stand']);
  assert.deepEqual(playerActions(h('A', '9')), ['draw']);
  assert.deepEqual(playerActions(h('A', '8')), ['stand']);
  assert.deepEqual(playerActions(h('A', '2', '3')), ['stand']);
});

test('banker must draw under four the same as a player', () => {
  assert.equal(mustDraw(h('A', '2')), true);
  assert.equal(mustDraw(h('A', '9')), true);
  assert.equal(mustDraw(h('2', '2')), false);
  assert.deepEqual(bankerActions(h('K', '2')), ['draw']);
  assert.deepEqual(bankerActions(h('2', '2')), ['draw', 'stand']);
  assert.deepEqual(bankerActions(h('4', '5')), ['stand']);
  assert.deepEqual(bankerActions(h('A', '2', '3')), ['stand']);
});

test('8, 9, blackjack 18/19 automatically stand for player and banker', () => {
  for (const cards of [h('3', '5'), h('4', '5'), h('A', '7'), h('A', '8'), h('10', '8'), h('K', '9')]) {
    assert.equal(isDo(cards), true);
    assert.deepEqual(playerActions(cards), ['stand']);
    assert.equal(canBankerDraw(cards), false);
  }
  assert.equal(isDo(h('A', '9')), false);
  assert.deepEqual(playerActions(h('A', '9')), ['draw']);
  assert.equal(canBankerDraw(h('A', '9')), true);
});

test('a banker showing do ends the hand, so nobody draws against it', () => {
  // 8 and 9 on two cards, and the agreed 18 / 19 pairs: all of them end it where it stands.
  for (const cards of [h('3', '5'), h('4', '5'), h('A', '7'), h('A', '8'), h('10', '8'), h('K', '9')]) {
    assert.equal(bankerDoEndsHand(cards), true);
  }
  // Anything else is played out: a banker under eight, A+9 (which must draw), and any hand the
  // banker has already drawn a third card into — even one worth nine.
  for (const cards of [h('2', '5'), h('A', '9'), h('2', '3', '4'), h('3', '3', '3')]) {
    assert.equal(bankerDoEndsHand(cards), false);
  }
  assert.equal(bankerDoEndsHand([]), false);
  assert.equal(bankerDoEndsHand(null), false);
});

test('against a do banker every hand stands as dealt', () => {
  const do9 = h('4', '5');
  const plain = h('2', '5');
  // Three points would have to draw and seven could choose to: against ဒို neither does.
  for (const player of [h('A', '2'), h('3', '4'), h('2', '2')]) {
    assert.equal(standsAsDealt(do9, player), true);
    assert.equal(standsAsDealt(plain, player), false);
  }
  // Against a plain banker a hand still stands when it has no draw to take.
  assert.equal(standsAsDealt(plain, h('4', '5')), true);
  assert.equal(standsAsDealt(plain, h('A', '2', '3')), true);
});

test('three-point catch targets a three-card player', () => {
  assert.equal(canCatchAtThree(h('A', '2'), h('2', '3', '4')), true);
  assert.equal(canCatchAtThree(h('A', '2'), h('2', '3')), false);
});
