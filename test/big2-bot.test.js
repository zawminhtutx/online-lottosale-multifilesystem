import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseBig2Play } from '../src/services/big2-bot.js';
import { readPlay } from '../src/services/big2-cards.js';

const c = (rank, suit) => ({ rank, suit });
const ranks = (cards) => cards.map((card) => `${card.rank}${card.suit[0]}`);

test('leading, a bot sheds as many cards as it can, cheaply', () => {
  // Nothing here makes two, three or five: the lowest single it is.
  const singles = [c('2', 'spades'), c('5', 'hearts'), c('3', 'clubs'), c('K', 'diamonds')];
  assert.deepEqual(ranks(chooseBig2Play(singles, null)), ['3c']);
  // A hand with a pair in it leads the pair rather than a card at a time.
  assert.deepEqual(
    ranks(chooseBig2Play([c('5', 'hearts'), c('5', 'clubs'), c('9', 'spades'), c('K', 'diamonds')], null)),
    ['5c', '5h'],
  );
  // And a hand that can make five leads five — which is what gives a player holding five of one
  // suit something to answer with.
  const withFlush = [
    c('3', 'hearts'), c('6', 'hearts'), c('9', 'hearts'), c('J', 'hearts'), c('K', 'hearts'),
    c('4', 'clubs'), c('7', 'spades'), c('10', 'diamonds'), c('2', 'clubs'),
  ];
  assert.deepEqual(ranks(chooseBig2Play(withFlush, null)), ['3h', '6h', '9h', 'Jh', 'Kh']);
  // The ၂ is never thrown away on a lead while anything else will do.
  assert.deepEqual(ranks(chooseBig2Play([c('2', 'spades'), c('2', 'hearts'), c('7', 'clubs')], null)), ['7c']);
  // Unless it is all that is left to lead.
  assert.deepEqual(ranks(chooseBig2Play([c('2', 'hearts'), c('2', 'spades')], null)), ['2h']);
  // Opening the game, every lead it looks at holds the ၃ ဒေါင့်.
  const opening = c('3', 'diamonds');
  assert.deepEqual(ranks(chooseBig2Play([...singles, opening], null, { mustInclude: opening })), ['3d', '3c']);
  assert.deepEqual(
    ranks(chooseBig2Play([opening, c('9', 'spades'), c('K', 'diamonds')], null, { mustInclude: opening })),
    ['3d'],
  );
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
  // The weakest five-card hand that answers is the one it spends: a straight before the flush it
  // keeps back for a hand it cannot answer otherwise.
  const both = [
    // A straight of mixed suits, and a flush of ဟက် whose highest card is lower than the straight's:
    // only the kind puts the straight first.
    c('6', 'clubs'), c('7', 'diamonds'), c('8', 'spades'), c('9', 'diamonds'), c('10', 'clubs'),
    c('3', 'hearts'), c('4', 'hearts'), c('5', 'hearts'), c('8', 'hearts'), c('9', 'hearts'),
  ];
  const spent = chooseBig2Play(both, [c('3', 'clubs'), c('4', 'clubs'), c('5', 'spades'), c('6', 'diamonds'), c('7', 'hearts')]);
  assert.equal(readPlay(spent).kind, 'straight');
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
