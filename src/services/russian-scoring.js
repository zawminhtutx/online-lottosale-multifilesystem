import { TIERS } from './russian-cards.js';
import { compareRussianOpponents, evaluateTier } from './russian-hands.js';

// ရာရှင် settlement: what a finished game comes to, tier by tier and pair by pair. Pure arithmetic
// over hands that have already been read — no database, no wallet (test/russian-scoring.test.js).
//
// Two ways a table settles, which is the room's `mode`:
//
//   all_pairs   ပတ်လည်ရှင်း — every player settles with every other. Four seats make six pairs.
//   vs_dealer   ဒိုင်နှင့်သာ — every player settles with the ဒိုင် and never with each other, the way
//               ရှမ်းကိုးမီး settles. Four seats make three pairs, and the ဒိုင် is in all of them.
//
// What a tier is worth is the room's own figure, one for each of the three:
//
//   rates = { top, middle, bottom }     points the winner of that tier collects
//
// and a hand that is worth more than a win multiplies it — the အဆ:
//
//   times = { top_trips, quads, straight_flush }
//
// ထိပ်သုံး (three of a kind in the three-card hand) is the only hand the top can hold that is worth
// more than winning; in the two five-card hands it is လေးချပ် and စထရိတ်ဖလပ်. THE WINNER'S HAND
// DECIDES THE အဆ: whoever takes the tier is paid for what they took it with, and the loser pays the
// same figure, so the table never creates a point it did not move.
//
// ဖဲပျက် (a foul) loses all three tiers to every opponent who did not foul, at those opponents' own
// hands' အဆ. Two fouled players settle nothing between them — the alternative would have them both
// pay, which would make points out of nothing.

/// The hands whose အဆ is more than one, by the tier that can hold them.
const TOP_BONUS = { trips: 'top_trips' };
const FIVE_BONUS = { quads: 'quads', straight_flush: 'straight_flush' };

/// What a hand multiplies its tier's rate by. Never less than one: an အဆ below a win would make
/// taking a tier with a good hand worth less than taking it with a bad one.
export function handTimes(tier, hand, times = {}) {
  if (!hand) return 1;
  const key = (tier === 'top' ? TOP_BONUS : FIVE_BONUS)[hand.category];
  const value = key ? Number(times[key]) : 1;
  return Number.isSafeInteger(value) && value > 1 ? value : 1;
}

const rateOf = (rates, tier) => {
  const value = Number(rates?.[tier]);
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
};

/// Reads a seat's three hands once, so a four-player game reads twelve hands and not seventy-two.
const readSeat = (seat, rules) => ({
  userId: seat.userId,
  fouled: Boolean(seat.fouled),
  hands: Object.fromEntries(TIERS.map(({ tier }) => {
    const cards = seat.arrangement?.[tier];
    return [tier, Array.isArray(cards) && cards.length ? evaluateTier(cards, rules) : null];
  })),
});

/// Which pairs of seats settle with each other, given the room's mode.
export function settlingPairs(seats, { mode = 'all_pairs', dealerUserId = null } = {}) {
  const pairs = [];
  for (let i = 0; i < seats.length; i += 1) {
    for (let j = i + 1; j < seats.length; j += 1) {
      if (mode === 'vs_dealer' && ![seats[i].userId, seats[j].userId].map(Number).includes(Number(dealerUserId))) continue;
      // In a ဒိုင် room the ဒိုင် is always the left-hand side of the pair, so a row reads "what the
      // ဒိုင် took off this player" and a player's own loss is never written down twice over.
      const dealerIsRight = mode === 'vs_dealer' && Number(seats[j].userId) === Number(dealerUserId);
      pairs.push(dealerIsRight ? [seats[j], seats[i]] : [seats[i], seats[j]]);
    }
  }
  return pairs;
}

/// What a finished game came to.
///
/// `seats` are `{ userId, arrangement: { top, middle, bottom }, fouled }`, already locked.
/// The answer is one row a pair — what each tier did and what it was worth — and one row a seat
/// with `delta`, the points to add to that player's wallet.
///
/// The deltas always sum to nought: this game moves points between the players and creates none.
/// That is the one property worth asserting over a sweep of generated games
/// (test/russian-scoring.test.js).
export function scoreRussianGame({ seats, mode = 'all_pairs', dealerUserId = null, rates = {}, times = {}, rules = {} }) {
  if (!Array.isArray(seats) || seats.length < 2 || seats.length > 4) {
    throw new RangeError('ရာရှင် settles two to four seats');
  }
  const read = seats.map((seat) => readSeat(seat, rules));
  const delta = new Map(read.map((seat) => [seat.userId, 0]));
  const pairs = [];

  for (const [a, b] of settlingPairs(read, { mode, dealerUserId })) {
    const row = { a: a.userId, b: b.userId, reason: 'tiers', points: 0 };
    // Two fouls cancel: neither hand was legal, so there is nothing to compare and nothing to pay.
    if (a.fouled && b.fouled) {
      for (const { tier } of TIERS) { row[tier] = 0; row[`${tier}_points`] = 0; }
      row.reason = 'foul';
      pairs.push(row);
      continue;
    }
    if (a.fouled || b.fouled) row.reason = 'foul';
    for (const { tier } of TIERS) {
      const rate = rateOf(rates, tier);
      // A foul loses the tier whatever is in it; otherwise the better hand takes it, and a tie
      // moves nothing.
      const won = a.fouled ? -1 : b.fouled ? 1 : compareRussianOpponents(a.hands[tier], b.hands[tier], rules);
      const winner = won > 0 ? a : won < 0 ? b : null;
      const points = winner === null ? 0 : rate * handTimes(tier, winner.hands[tier], times);
      row[tier] = won === 0 ? 0 : (won > 0 ? 1 : -1);
      row[`${tier}_points`] = points;
      row.points += won > 0 ? points : won < 0 ? -points : 0;
    }
    delta.set(a.userId, delta.get(a.userId) + row.points);
    delta.set(b.userId, delta.get(b.userId) - row.points);
    pairs.push(row);
  }

  return {
    pairs,
    seats: read.map((seat) => ({
      userId: seat.userId,
      fouled: seat.fouled,
      delta: delta.get(seat.userId),
    })),
  };
}

/// The most one seat can be asked for in one game, which is what is held out of their wallet before
/// the cards come out — so nobody plays a hand they cannot pay for.
///
/// The worst case is every opponent taking all three tiers with the dearest hand each tier can
/// hold. How many opponents a seat has is the room's mode: at a ပတ်လည် table everybody faces
/// everybody, and at a ဒိုင် table a player faces only the ဒိုင် — but THE ဒိုင် FACES THEM ALL, so
/// the ဒိုင်'s hold is the whole table's and a player's is one share of it.
export function russianMaximumLoss({ players, mode = 'all_pairs', isDealer = false, rates = {}, times = {} }) {
  if (!Number.isInteger(players) || players < 2 || players > 4) {
    throw new RangeError('ရာရှင် seats two to four players');
  }
  const five = Math.max(1, Number(times.quads) || 1, Number(times.straight_flush) || 1);
  const perOpponent = rateOf(rates, 'top') * Math.max(1, Number(times.top_trips) || 1)
    + rateOf(rates, 'middle') * five
    + rateOf(rates, 'bottom') * five;
  const opponents = mode === 'vs_dealer' ? (isDealer ? players - 1 : 1) : players - 1;
  return perOpponent * opponents;
}

/// The house's cut of what a seat won, as both other games take theirs: a share of winnings and of
/// nothing else, so a table where a player broke even costs them nothing (services/big2-settlement.js).
export function russianHouseFee(delta, feePercent) {
  if (!Number.isSafeInteger(delta)) throw new RangeError('Invalid settlement amount');
  if (!Number.isInteger(feePercent) || feePercent < 0 || feePercent > 100) throw new RangeError('Invalid fee percent');
  if (delta <= 0) return 0;
  return Number((BigInt(delta) * BigInt(feePercent)) / 100n);
}
