import { test } from 'node:test';
import assert from 'node:assert/strict';

import { dealHands } from '../src/services/russian-cards.js';
import { arrangeRussianHand } from '../src/services/russian-bot.js';
import {
  handTimes, russianHouseFee, russianMaximumLoss, scoreRussianGame, settlingPairs,
} from '../src/services/russian-scoring.js';
import { evaluateTier } from '../src/services/russian-hands.js';

// ရာရှင် settlement. Pure arithmetic over hands already read, so every rule here is pinned down
// without a database (services/russian-scoring.js).

const SUITS = { s: 'spades', h: 'hearts', d: 'diamonds', c: 'clubs' };
const cards = (text) => text.split(' ').map((token) => ({
  rank: token.slice(0, -1), suit: SUITS[token.slice(-1)],
}));
const seat = (userId, top, middle, bottom, { fouled = false } = {}) => ({
  userId, fouled, arrangement: { top: cards(top), middle: cards(middle), bottom: cards(bottom) },
});

const RATES = { top: 100, middle: 200, bottom: 300 };
const TIMES = { top_trips: 3, quads: 4, straight_flush: 5 };

// Two ordinary hands: A wins the top and the middle, B wins the bottom.
const plain = () => [
  seat(1, 'Ks Kd 2c', 'As Ad 7c 5s 3h', '8s 8d 8c 4s 2h'),
  seat(2, 'Qs Qd 3c', 'Jh Jd 9c 6s 2d', 'Ah Kh Qh Jh 9h'),
];

test('each tier is worth the room\'s own figure for it', () => {
  const { pairs, seats } = scoreRussianGame({ seats: plain(), rates: RATES, times: TIMES });
  assert.equal(pairs.length, 1);
  const [pair] = pairs;
  // Kings over queens on top, aces up over jacks up in the middle, a flush over trips at the back.
  assert.deepEqual([pair.top, pair.middle, pair.bottom], [1, 1, -1]);
  assert.equal(pair.top_points, 100);
  assert.equal(pair.middle_points, 200);
  assert.equal(pair.bottom_points, 300);
  assert.equal(pair.points, 100 + 200 - 300);
  assert.equal(seats[0].delta, 0);
  assert.equal(seats[1].delta, 0);   // two tiers at 100 and 200 against one at 300: level
});

test('a tie in a tier moves nothing at all', () => {
  const tied = [
    seat(1, 'Ks Kd 2c', 'As Ad 7c 5s 3h', '8s 8d 8c 4s 2h'),
    seat(2, 'Kh Kc 2d', 'Ah Ac 7d 5h 3s', '8h 7s 6c 5d 4d'),
  ];
  const { pairs } = scoreRussianGame({ seats: tied, rates: RATES, times: TIMES });
  assert.equal(pairs[0].top, 0);          // a three-card pair of kings either way
  assert.equal(pairs[0].top_points, 0);
  assert.equal(pairs[0].middle, 0);       // aces up with the same kickers
  assert.equal(pairs[0].middle_points, 0);
  assert.equal(pairs[0].bottom, -1);      // and a straight takes the back off three eights
  assert.equal(pairs[0].points, -300);    // the one tier nobody tied is the whole of the pair
});

test('new games break equal ranks by the highest card suit', () => {
  const seats = [
    seat(1, 'Ks 9d 7c', '2c 3d 4h 5c 6s', 'As Ad Ac Kh Kd'),
    seat(2, 'Kh 9c 7d', '2d 3c 4d 5h 6h', 'Ah Kc Ks Qh Qd'),
  ];
  const { pairs, seats: settled } = scoreRussianGame({ seats, rates: RATES, times: TIMES,
    rules: { suit_tiebreak: true } });
  assert.equal(pairs[0].top, 1); // K spades beats K hearts on K-9-7
  assert.equal(pairs[0].middle, 1); // 6 spades beats 6 hearts on 2-3-4-5-6
  assert.equal(pairs[0].top_points, 100);
  assert.equal(pairs[0].middle_points, 200);
  assert.equal(settled.reduce((sum, row) => sum + row.delta, 0), 0);
});

test('ထိပ်သုံး, လေးချပ် and စထရိတ်ဖလပ် multiply the tier they win', () => {
  const special = [
    seat(1, '9h 9d 9c', 'As Ad Ac Ah 2s', 'Ks Qs Js 10s 9s'),
    seat(2, 'Ks Kd 2c', '5h 5d 5c 4s 4h', 'Ah Kh Qh Jh 9h'),
  ];
  const { pairs, seats } = scoreRussianGame({ seats: special, rates: RATES, times: TIMES });
  const [pair] = pairs;
  assert.equal(pair.top_points, 100 * 3);        // ထိပ်သုံး
  assert.equal(pair.middle_points, 200 * 4);     // လေးချပ်
  assert.equal(pair.bottom_points, 300 * 5);     // စထရိတ်ဖလပ်
  assert.equal(pair.points, 300 + 800 + 1500);
  assert.equal(seats[0].delta, 2600);
  assert.equal(seats[1].delta, -2600);
});

test("the WINNER's hand decides the အဆ, and a loser's dearer hand multiplies nothing", () => {
  // An အဆ the admin set the other way round, to make the rule unmistakable: လေးချပ် pays nine
  // times over and စထရိတ်ဖလပ် only twice. A စထရိတ်ဖလပ် still BEATS လေးချပ်, so the tier pays
  // twice and not nine times — the hand that won it is the hand that is paid for.
  const upsideDown = { top_trips: 3, quads: 9, straight_flush: 2 };
  const beaten = [
    seat(1, 'Ks Kd 2c', '7h 7d 7c 5s 3h', 'As Ad Ac Ah 9d'),   // trips, then four aces
    seat(2, 'Qs Qd 3c', '9h 8h 7s 6d 5c', '9s 8s 7s 6s 5s'),   // a straight, then a straight flush
  ];
  const { pairs } = scoreRussianGame({ seats: beaten, rates: RATES, times: upsideDown });
  assert.equal(pairs[0].bottom, -1);                 // the straight flush took the back
  assert.equal(pairs[0].bottom_points, 300 * 2);     // at ITS အဆ, not the four aces' nine
  assert.equal(handTimes('bottom', evaluateTier(cards('As Ad Ac Ah 9d')), upsideDown), 9);
  assert.equal(handTimes('bottom', evaluateTier(cards('9s 8s 7s 6s 5s')), upsideDown), 2);
  // The top hand knows nothing of flushes or straights, so nothing there multiplies but ထိပ်သုံး.
  assert.equal(handTimes('top', evaluateTier(cards('Qs Js 10s')), TIMES), 1);
  assert.equal(handTimes('top', evaluateTier(cards('9h 9d 9c')), TIMES), 3);
  // An အဆ of nought or one is a win and nothing more — never a discount.
  assert.equal(handTimes('top', evaluateTier(cards('9h 9d 9c')), { top_trips: 0 }), 1);
  assert.equal(handTimes('bottom', evaluateTier(cards('Ks Qs Js 10s 9s')), {}), 1);
});

test('ဖဲပျက် loses all three tiers, at the opponent\'s own အဆ', () => {
  const fouled = [
    seat(1, 'As Ad Ac', 'Ks Kd 2c 3h 4s', '5h 6d 7c 8s 9h', { fouled: true }),
    seat(2, 'Ks Kd 2c', '9s 8s 7s 6s 5s', 'Ah Ad Ac As 2h'),
  ];
  const { pairs, seats } = scoreRussianGame({ seats: fouled, rates: RATES, times: TIMES });
  const [pair] = pairs;
  assert.equal(pair.reason, 'foul');
  assert.deepEqual([pair.top, pair.middle, pair.bottom], [-1, -1, -1]);
  // The clean hand is paid for what it actually holds: a straight flush in the middle and four
  // aces at the back, whatever the fouled player had in front of them.
  assert.equal(pair.top_points, 100);
  assert.equal(pair.middle_points, 200 * 5);
  assert.equal(pair.bottom_points, 300 * 4);
  assert.equal(seats[0].delta, -(100 + 1000 + 1200));
  assert.equal(seats[1].delta, 100 + 1000 + 1200);
});

test('two fouled players settle nothing between them', () => {
  const both = [
    seat(1, 'As Ad Ac', 'Ks Kd 2c 3h 4s', '5h 6d 7c 8s 9h', { fouled: true }),
    seat(2, 'Ks Kd Kc', '9s 8d 2c 3h 4s', '5s 6s 7c 8h 9d', { fouled: true }),
  ];
  const { pairs, seats } = scoreRussianGame({ seats: both, rates: RATES, times: TIMES });
  assert.equal(pairs[0].reason, 'foul');
  assert.equal(pairs[0].points, 0);
  // Both paying would make points out of nothing, which no settlement here may ever do.
  assert.equal(seats[0].delta, 0);
  assert.equal(seats[1].delta, 0);
});

test('ပတ်လည်ရှင်း: four seats make six pairs, and everybody faces everybody', () => {
  const four = [
    seat(1, 'Ks Kd 2c', 'As Ad 7c 5s 3h', '8s 8d 8c 4s 4h'),
    seat(2, 'Qs Qd 3c', 'Jh Jd 9c 6s 2h', 'Ah Kh Qh Jh 9h'),
    seat(3, 'Js Jd 4c', '10h 10d 8c 5h 2d', '7s 7d 7c 3s 3d'),
    seat(4, '10s 10d 5c', '9h 9d 6c 4h 2c', '6s 6d 6c 2s 2h'),
  ];
  const { pairs, seats } = scoreRussianGame({ seats: four, rates: RATES, times: TIMES });
  assert.equal(pairs.length, 6);
  assert.equal(settlingPairs(four).length, 6);
  assert.equal(seats.reduce((total, row) => total + row.delta, 0), 0);
});

test('ဒိုင်နှင့်သာ: every pair holds the ဒိုင်, and two players never pay each other', () => {
  const four = [
    seat(1, 'Ks Kd 2c', 'As Ad 7c 5s 3h', '8s 8d 8c 4s 4h'),     // the ဒိုင်
    seat(2, 'Qs Qd 3c', 'Jh Jd 9c 6s 2h', 'Ah Kh Qh Jh 9h'),
    seat(3, 'Js Jd 4c', '10h 10d 8c 5h 2d', '7s 7d 7c 3s 3d'),
    seat(4, '10s 10d 5c', '9h 9d 6c 4h 2c', '6s 6d 6c 2s 2h'),
  ];
  const { pairs, seats } = scoreRussianGame({ seats: four, mode: 'vs_dealer', dealerUserId: 1, rates: RATES, times: TIMES });
  assert.equal(pairs.length, 3);
  // The ဒိုင် is the left-hand side of every row, so a row reads "what the ဒိုင် took off this seat".
  assert.ok(pairs.every((pair) => pair.a === 1));
  assert.deepEqual(pairs.map((pair) => pair.b), [2, 3, 4]);
  assert.equal(seats.reduce((total, row) => total + row.delta, 0), 0);
  // Whatever the ဒိုင် is up or down is exactly the other three put together, the other way round.
  const dealer = seats.find((row) => row.userId === 1);
  const rest = seats.filter((row) => row.userId !== 1).reduce((total, row) => total + row.delta, 0);
  assert.equal(dealer.delta, -rest);
  // A two-seat ဒိုင် table is the same as a two-seat ပတ်လည် one: there is only ever one pair.
  assert.equal(settlingPairs(four.slice(0, 2), { mode: 'vs_dealer', dealerUserId: 1 }).length, 1);
});

test('a table played for nothing settles nothing', () => {
  const { seats, pairs } = scoreRussianGame({ seats: plain(), rates: { top: 0, middle: 0, bottom: 0 }, times: TIMES });
  assert.ok(pairs[0].top !== 0);                 // the tiers were still compared and still won
  assert.equal(pairs[0].points, 0);              // and were worth nothing, which is the point
  assert.equal(seats[0].delta, 0);
});

test('the hold is the worst the table can cost one seat', () => {
  // Every opponent taking all three tiers with the dearest hand each can hold.
  const worst = 100 * 3 + 200 * 5 + 300 * 5;
  assert.equal(russianMaximumLoss({ players: 2, rates: RATES, times: TIMES }), worst);
  assert.equal(russianMaximumLoss({ players: 4, rates: RATES, times: TIMES }), worst * 3);
  // At a ဒိုင် table a player faces only the ဒိုင် — but the ဒိုင် faces the whole table, so the
  // ဒိုင်'s hold is three shares and a player's is one.
  assert.equal(russianMaximumLoss({ players: 4, mode: 'vs_dealer', rates: RATES, times: TIMES }), worst);
  assert.equal(russianMaximumLoss({ players: 4, mode: 'vs_dealer', isDealer: true, rates: RATES, times: TIMES }), worst * 3);
  assert.equal(russianMaximumLoss({ players: 2, rates: { top: 0, middle: 0, bottom: 0 }, times: TIMES }), 0);
  assert.throws(() => russianMaximumLoss({ players: 5, rates: RATES }), RangeError);
});

test('the house takes a share of winnings and of nothing else', () => {
  assert.equal(russianHouseFee(1000, 5), 50);
  assert.equal(russianHouseFee(0, 5), 0);
  assert.equal(russianHouseFee(-1000, 5), 0);     // a loser is never charged for losing
  assert.equal(russianHouseFee(1000, 0), 0);
  assert.throws(() => russianHouseFee(1000, 101), RangeError);
});

test('the deltas of a generated game always sum to nought', () => {
  // The one property the whole settlement rests on: this game moves points between the players and
  // creates none. Every hand is arranged by the house's own arranger, so none of them fouls.
  for (let round = 0; round < 60; round += 1) {
    for (const [players, mode] of [[2, 'all_pairs'], [3, 'all_pairs'], [4, 'all_pairs'], [4, 'vs_dealer'], [3, 'vs_dealer']]) {
      const hands = dealHands(players);
      const seats = hands.map((hand, index) => ({
        userId: index + 1,
        arrangement: arrangeRussianHand(hand),
        // Every fourth game, one seat fouls — a foul must balance as exactly as a win does.
        fouled: round % 4 === 0 && index === players - 1,
      }));
      const { seats: settled, pairs } = scoreRussianGame({
        seats, mode, dealerUserId: 1, rates: RATES, times: TIMES,
      });
      assert.equal(settled.reduce((total, row) => total + row.delta, 0), 0,
        `${players} seats, ${mode}: the table did not balance`);
      // And no seat can be asked for more than the hold taken from it before the cards came out.
      for (const row of settled) {
        const hold = russianMaximumLoss({
          players, mode, isDealer: mode === 'vs_dealer' && row.userId === 1, rates: RATES, times: TIMES,
        });
        assert.ok(-row.delta <= hold,
          `${players} seats, ${mode}: a seat lost ${-row.delta} against a hold of ${hold}`);
      }
      assert.ok(pairs.length > 0);
    }
  }
});
