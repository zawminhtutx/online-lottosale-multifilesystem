import { test } from 'node:test';
import assert from 'node:assert/strict';
import { botDecision } from '../src/services/shan-bot.js';

const hand = (...ranks) => ranks.map((rank) => ({ rank, suit: 'clubs' }));

test('bot draws on A plus 9 and stands on blackjack', () => {
  assert.deepEqual(botDecision(hand('A', '9'), []), { action: 'draw' });
  assert.deepEqual(botDecision(hand('A', '8'), []), { action: 'stand' });
});

test('a three-point banker catches only a three-card player', () => {
  const opponents = [{ id: 1, cardCount: 2, catchable: true }, { id: 2, cardCount: 3, catchable: true }];
  assert.deepEqual(botDecision(hand('A', '2'), opponents, { catchEnabled: true }), { action: 'catch', targetId: 2 });
  assert.deepEqual(botDecision(hand('A', '2'), [opponents[0]], { catchEnabled: true }), { action: 'draw' });
  assert.deepEqual(botDecision(hand('A', 'A', 'A'), opponents, { catchEnabled: true }), { action: 'catch', targetId: 2 });
  assert.deepEqual(botDecision(hand('A', 'A'), opponents, { catchEnabled: true }), { action: 'draw' });
});

test('target mode preserves blackjack and mandatory A+9, and uses valid choices', () => {
  const options = { playerWinTarget: 40, catchEnabled: false };
  assert.deepEqual(botDecision(hand('A', '8'), [], options), { action: 'stand' });
  assert.deepEqual(botDecision(hand('A', '9'), [], options), { action: 'draw' });
  assert.deepEqual(botDecision(hand('2', '2'), [], options), { action: 'draw' });
  assert.deepEqual(botDecision(hand('4', '4'), [], options), { action: 'stand' });
  for (let i = 0; i < 50; i++) assert.ok(['draw', 'stand'].includes(botDecision(hand('4', '4'), [], { playerWinTarget: 60 }).action));
});

test('manual per-point settings control bot banker, except mandatory rules', () => {
  const settings = { drawPoints: [0, 2, 7], catchEnabled: false };
  assert.deepEqual(botDecision(hand('A', 'A'), [], settings), { action: 'draw' });
  // 0–3 must draw even when the point is left out of drawPoints.
  assert.deepEqual(botDecision(hand('A', '2'), [], settings), { action: 'draw' });
  assert.deepEqual(botDecision(hand('3', '4'), [], settings), { action: 'draw' });
  assert.deepEqual(botDecision(hand('4', '4'), [], { drawPoints: [8] }), { action: 'stand' });
  assert.deepEqual(botDecision(hand('A', '9'), [], { drawPoints: [] }), { action: 'draw' });
});
