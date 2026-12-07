import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handPenalty, houseFee, maximumLoss, penaltyMultiplier, settleGame } from '../src/services/big2-settlement.js';

test('cards left cost more the more of them there are', () => {
  for (const [left, times] of [[0, 1], [1, 1], [7, 1], [8, 2], [9, 2], [10, 3], [12, 3], [13, 4]]) {
    assert.equal(penaltyMultiplier(left), times, `${left} cards left`);
  }
  // At 100 a card: seven cards cost 700, eight cost 1,600, ten 3,000 and a whole hand 5,200.
  assert.deepEqual([7, 8, 10, 13].map((left) => handPenalty(left, 100)), [700, 1600, 3000, 5200]);
  assert.equal(handPenalty(0, 100), 0);
  assert.throws(() => penaltyMultiplier(14), /Invalid cards left/);
});

test('only the winner collects, unless the table settles all round', () => {
  const seats = [
    { userId: 1, cardsLeft: 0 }, // played their last card
    { userId: 2, cardsLeft: 2 },
    { userId: 3, cardsLeft: 9 }, // doubled
    { userId: 4, cardsLeft: 13 }, // never played a card: four times over
  ];
  // Losers pay their own hand to the winner, and nothing to each other.
  const toWinner = settleGame({ seats, perCard: 100 });
  assert.deepEqual(toWinner.map((row) => row.delta), [200 + 1800 + 5200, -200, -1800, -5200]);
  assert.deepEqual(toWinner.map((row) => row.won), [true, false, false, false]);
  assert.equal(toWinner.reduce((sum, row) => sum + row.delta, 0), 0);

  // ပတ်လှည့်ရှင်း: every pair settles the difference, so the player with two cards left collects
  // from the two who held more even though they did not win.
  const allRound = settleGame({ seats, perCard: 100, settleAll: true });
  const delta = (userId) => allRound.find((row) => row.userId === userId).delta;
  assert.equal(delta(1), 200 + 1800 + 5200); // against three empty-handed differences
  assert.equal(delta(2), -200 + (1800 - 200) + (5200 - 200));
  assert.equal(delta(3), -1800 - (1800 - 200) + (5200 - 1800));
  assert.equal(delta(4), -5200 - (5200 - 200) - (5200 - 1800));
  assert.equal(allRound.reduce((sum, row) => sum + row.delta, 0), 0);
});

test('the pot goes to the winner, and the two ways of paying add up', () => {
  const seats = [{ userId: 1, cardsLeft: 0 }, { userId: 2, cardsLeft: 3 }, { userId: 3, cardsLeft: 5 }];
  // Entry money alone: the winner takes what the others put in.
  assert.deepEqual(settleGame({ seats, baseStake: 500 }).map((row) => row.delta), [1000, -500, -500]);
  // Both together — ပွဲဝင်ကြေး and a rate a card: the winner takes the pot and the hands as well.
  const both = settleGame({ seats, baseStake: 500, perCard: 100 });
  assert.deepEqual(both.map((row) => row.delta), [1000 + 300 + 500, -500 - 300, -500 - 500]);
  assert.equal(both.reduce((sum, row) => sum + row.delta, 0), 0);
  // A game with neither moves no money at all, which is how a room is played for nothing.
  assert.deepEqual(settleGame({ seats }).map((row) => row.delta), [0, 0, 0]);
});

test('a game ends with exactly one empty hand', () => {
  assert.throws(() => settleGame({ seats: [{ userId: 1, cardsLeft: 1 }, { userId: 2, cardsLeft: 2 }] }), /one empty hand/);
  assert.throws(() => settleGame({ seats: [{ userId: 1, cardsLeft: 0 }, { userId: 2, cardsLeft: 0 }] }), /one empty hand/);
  assert.throws(() => settleGame({ seats: [{ userId: 1, cardsLeft: 0 }] }), /two to four/);
});

test('what is held out of a wallet is the worst the game can cost', () => {
  // A hand never played at all, at 100 a card, is 5,200 — against one opponent, or against three
  // when they all settle with each other — and the entry money on top.
  assert.equal(maximumLoss({ players: 4, perCard: 100, baseStake: 500 }), 500 + 5200);
  assert.equal(maximumLoss({ players: 4, perCard: 100, baseStake: 500, settleAll: true }), 500 + 5200 * 3);
  assert.equal(maximumLoss({ players: 2, perCard: 100, settleAll: true }), 5200);
  assert.equal(maximumLoss({ players: 3, perCard: 0, baseStake: 500 }), 500);
  // And it covers what any settlement can actually take off a player.
  const worst = settleGame({
    seats: [{ userId: 1, cardsLeft: 0 }, { userId: 2, cardsLeft: 13 }, { userId: 3, cardsLeft: 0 + 1 }, { userId: 4, cardsLeft: 2 }],
    perCard: 100, baseStake: 500, settleAll: true,
  }).find((row) => row.userId === 2);
  assert.ok(-worst.delta <= maximumLoss({ players: 4, perCard: 100, baseStake: 500, settleAll: true }));
});

test('the house takes its cut of the pot alone', () => {
  assert.equal(houseFee(1000, 5), 50);
  assert.equal(houseFee(999, 5), 49); // rounded down, as every other fee here is
  assert.equal(houseFee(-1000, 5), 0);
  assert.equal(houseFee(0, 5), 0);
  assert.equal(houseFee(1000, 0), 0);
  assert.throws(() => houseFee(1000, 101), /Invalid fee percent/);

  // Every row says how much of its result came out of the pot, and that is the only part the house
  // touches: a table played for a rate a card and no entry money owes it nothing.
  const seats = [{ userId: 1, cardsLeft: 0 }, { userId: 2, cardsLeft: 3 }, { userId: 3, cardsLeft: 5 }];
  const cardsOnly = settleGame({ seats, perCard: 100 });
  assert.deepEqual(cardsOnly.map((row) => row.pot), [0, 0, 0]);
  assert.equal(houseFee(cardsOnly[0].pot, 5), 0);
  assert.ok(cardsOnly[0].delta > 0); // won, and keeps the whole of it

  // With entry money of 500 from each of three players, the winner's pot is 1,000 and the house
  // takes 50 of it — not a point of the 800 won off the cards.
  const withPot = settleGame({ seats, baseStake: 500, perCard: 100 });
  assert.deepEqual(withPot.map((row) => row.pot), [1000, 0, 0]);
  assert.equal(withPot[0].delta, 1000 + 300 + 500);
  assert.equal(houseFee(withPot[0].pot, 5), 50);
});
