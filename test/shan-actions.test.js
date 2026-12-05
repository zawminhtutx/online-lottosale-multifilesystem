import { test } from 'node:test';
import assert from 'node:assert/strict';
import { playerActions, canBankerDraw, canCatchAtThree, isDo } from '../src/services/shan-actions.js';

const h = (...ranks) => ranks.map((rank) => ({ rank, suit: 'clubs' }));

test('players must draw under four and may choose from four through seven', () => {
  assert.deepEqual(playerActions(h('A', '2')), ['draw']);
  assert.deepEqual(playerActions(h('2', '2')), ['draw', 'stand']);
  assert.deepEqual(playerActions(h('A', '9')), ['draw']);
  assert.deepEqual(playerActions(h('A', '8')), ['stand']);
  assert.deepEqual(playerActions(h('A', '2', '3')), ['stand']);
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

test('three-point catch targets a three-card player', () => {
  assert.equal(canCatchAtThree(h('A', '2'), h('2', '3', '4')), true);
  assert.equal(canCatchAtThree(h('A', '2'), h('2', '3')), false);
});
