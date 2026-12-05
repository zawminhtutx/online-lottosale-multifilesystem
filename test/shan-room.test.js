import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bankerTurnFinished, disconnectedBankerDeadline, reconcileBot } from '../src/services/shan-room.js';

const room = { humanCount: 2, botPresent: true, bankerIsBot: true, bankerHandsPlayed: 2, bankerBankroll: 5000 };

test('bot enters below three humans and empty rooms close', () => {
  assert.deepEqual(reconcileBot({ ...room, botPresent: false }), { botPresent: true, closeRoom: false });
  assert.deepEqual(reconcileBot({ ...room, humanCount: 0 }), { botPresent: false, closeRoom: true });
});

test('bot banker finishes its turn before leaving at three humans', () => {
  assert.equal(reconcileBot({ ...room, humanCount: 3 }).botPresent, true);
  assert.equal(reconcileBot({ ...room, humanCount: 3, bankerHandsPlayed: 5 }).botPresent, false);
  assert.equal(reconcileBot({ ...room, humanCount: 3, bankerBankroll: 0 }).botPresent, false);
});

test('banker turn ends after five hands or a depleted bankroll', () => {
  assert.equal(bankerTurnFinished(4, 1), false);
  assert.equal(bankerTurnFinished(5, 1), true);
  assert.equal(bankerTurnFinished(2, 0), true);
});

test('disconnected banker has fifteen seconds to return', () => {
  assert.deepEqual(disconnectedBankerDeadline(1000, 15999), { remainingMs: 1, replaceBanker: false });
  assert.deepEqual(disconnectedBankerDeadline(1000, 16000), { remainingMs: 0, replaceBanker: true });
});
