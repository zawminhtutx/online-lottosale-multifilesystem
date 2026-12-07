import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseBig2Play } from '../src/services/big2-bot.js';

const c = (rank, suit) => ({ rank, suit });
const ranks = (cards) => cards.map((card) => `${card.rank}${card.suit[0]}`);

test('leading, a bot plays its lowest card', () => {
  const hand = [c('2', 'spades'), c('5', 'hearts'), c('3', 'clubs'), c('K', 'diamonds')];
  assert.deepEqual(ranks(chooseBig2Play(hand, null)), ['3c']);
  // Opening the game, the ၃ ဒေါင့် has to be in the play, so that is what it leads.
  const opening = c('3', 'diamonds');
  assert.deepEqual(ranks(chooseBig2Play([...hand, opening], null, { mustInclude: opening })), ['3d']);
  assert.equal(chooseBig2Play([], null), null);
});

test('following, a bot answers with the cheapest thing that beats the table', () => {
  const hand = [c('4', 'clubs'), c('9', 'hearts'), c('9', 'spades'), c('2', 'spades'), c('J', 'diamonds')];
  // A single on the table: the smallest card that beats it, keeping the ၂ for later.
  assert.deepEqual(ranks(chooseBig2Play(hand, [c('6', 'hearts')])), ['9h']);
  // Nothing in hand beats it, so it passes rather than throwing its best card away.
  assert.equal(chooseBig2Play([c('4', 'clubs'), c('5', 'clubs')], [c('2', 'spades')]), null);
  // A pair is answered by a pair, and only by one that beats it.
  assert.deepEqual(ranks(chooseBig2Play(hand, [c('7', 'hearts'), c('7', 'clubs')])), ['9h', '9s']);
  assert.equal(chooseBig2Play(hand, [c('A', 'hearts'), c('A', 'clubs')]), null);
  // And five cards by five: a straight that beats the one on the table.
  const fiveCards = [c('5', 'clubs'), c('6', 'hearts'), c('7', 'spades'), c('8', 'diamonds'), c('9', 'clubs')];
  assert.deepEqual(
    ranks(chooseBig2Play(fiveCards, [c('3', 'hearts'), c('4', 'clubs'), c('5', 'spades'), c('6', 'diamonds'), c('7', 'hearts')])),
    ['5c', '6h', '7s', '8d', '9c'],
  );
  // Three cards on the table and none of a kind in hand: a pass.
  assert.equal(chooseBig2Play(hand, [c('4', 'hearts'), c('4', 'spades'), c('4', 'diamonds')]), null);
});

test('a bot never plays a card it has not got, nor an impossible answer', () => {
  const hand = [c('3', 'clubs'), c('3', 'hearts'), c('K', 'spades')];
  // Its answer comes out of its own hand, every time.
  for (const table of [null, [c('2', 'diamonds')], [c('2', 'hearts'), c('2', 'clubs')]]) {
    const play = chooseBig2Play(hand, table);
    if (play === null) continue;
    for (const card of play) {
      assert.ok(hand.some((held) => held.rank === card.rank && held.suit === card.suit), `${card.rank}${card.suit} is in hand`);
    }
  }
  // The ၂ of စပိတ် cannot be beaten at all, so a hand without one passes.
  assert.equal(chooseBig2Play(hand, [c('2', 'spades')]), null);
});
