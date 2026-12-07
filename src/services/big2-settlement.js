// Big 2 settlement: pure arithmetic over the cards left in each hand when somebody plays their
// last one. No banker takes the other side here — the players settle with each other — so this is
// where the money rules of the game live (test/big2-settlement.test.js).

// The cards still in a loser's hand cost more the more of them there are, which is what keeps a
// hopeless hand being played out rather than sat on. The admin sets the rate a card costs; these
// multipliers are the game's own and the same at every table.
export const PENALTY_STEPS = [
  { from: 13, times: 4 }, // not one card played all game
  { from: 10, times: 3 },
  { from: 8, times: 2 },
];

export function penaltyMultiplier(cardsLeft) {
  if (!Number.isInteger(cardsLeft) || cardsLeft < 0 || cardsLeft > 13) throw new RangeError('Invalid cards left');
  return PENALTY_STEPS.find((step) => cardsLeft >= step.from)?.times ?? 1;
}

// What one hand is worth against it being empty: the cards left, at the room's rate, multiplied for
// holding many of them. The winner's hand is empty and so costs nothing.
export function handPenalty(cardsLeft, perCard) {
  if (!Number.isSafeInteger(perCard) || perCard < 0) throw new RangeError('Invalid rate per card');
  return cardsLeft * perCard * penaltyMultiplier(cardsLeft);
}

// How a game is settled. Each seat is { userId, cardsLeft }; exactly one of them is empty-handed
// and has won.
//
//   perCard   points a card left in hand costs (ကဒ်တစ်ချပ်), 0 for a game played for the pot alone;
//   baseStake points every player put in before the cards came out (ပွဲဝင်ကြေး), 0 for none;
//   settleAll ပတ်လှည့်ရှင်း — true: every player settles with every other, so a player holding few
//             cards still collects from one holding many even though neither won; false: only the
//             winner collects, and each loser pays their own hand and nothing more.
//
// The answer is one row per seat with `delta`, the points to add to that player's wallet: the
// winner's is positive, and the deltas always sum to nought — this game moves money between the
// players and creates none. `pot` is the entry money the winner collected, which is the one figure
// the house takes its cut of (services/big2-game.js), so that cut can be read and audited on its
// own: what the players win off each other's cards is theirs.
export function settleGame({ seats, perCard = 0, baseStake = 0, settleAll = false }) {
  if (!Array.isArray(seats) || seats.length < 2 || seats.length > 4) throw new RangeError('Big 2 seats two to four players');
  if (!Number.isSafeInteger(baseStake) || baseStake < 0) throw new RangeError('Invalid base stake');
  const winners = seats.filter((seat) => seat.cardsLeft === 0);
  if (winners.length !== 1) throw new RangeError('A game ends with exactly one empty hand');

  const penalty = new Map(seats.map((seat) => [seat.userId, handPenalty(seat.cardsLeft, perCard)]));
  const cards = new Map(seats.map((seat) => [seat.userId, seat.cardsLeft]));
  const winner = winners[0].userId;

  const delta = new Map(seats.map((seat) => [seat.userId, 0]));
  // The pot: everybody's entry money goes to whoever played their last card.
  const pot = baseStake > 0 ? baseStake * (seats.length - 1) : 0;
  if (baseStake > 0) {
    for (const seat of seats) delta.set(seat.userId, seat.userId === winner ? pot : -baseStake);
  }
  if (perCard > 0) {
    if (settleAll) {
      // Every pair of players settles the difference between their hands, so a player who got rid
      // of most of their cards is paid by one who got rid of few, winner or not.
      for (let i = 0; i < seats.length; i += 1) {
        for (let j = i + 1; j < seats.length; j += 1) {
          const a = seats[i].userId;
          const b = seats[j].userId;
          const difference = penalty.get(a) - penalty.get(b);
          delta.set(a, delta.get(a) - difference);
          delta.set(b, delta.get(b) + difference);
        }
      }
    } else {
      for (const seat of seats) {
        if (seat.userId === winner) continue;
        delta.set(seat.userId, delta.get(seat.userId) - penalty.get(seat.userId));
        delta.set(winner, delta.get(winner) + penalty.get(seat.userId));
      }
    }
  }
  return seats.map((seat) => ({
    userId: seat.userId,
    cardsLeft: cards.get(seat.userId),
    multiplier: penaltyMultiplier(cards.get(seat.userId)),
    penalty: penalty.get(seat.userId),
    delta: delta.get(seat.userId),
    // What of that came out of the pot: the winner's alone, and the only part the house touches.
    pot: seat.userId === winner ? pot : 0,
    won: seat.userId === winner,
  }));
}

// The most a seat can be asked for in one game, which is what is held out of their wallet before
// the cards come out: the entry money, and a whole hand never played at all — against every other
// player when they all settle with each other.
export function maximumLoss({ players, perCard = 0, baseStake = 0, settleAll = false }) {
  if (!Number.isInteger(players) || players < 2 || players > 4) throw new RangeError('Big 2 seats two to four players');
  const worstHand = handPenalty(13, perCard);
  return baseStake + worstHand * (settleAll ? players - 1 : 1);
}

// The house's cut: a share of the **pot** the winner collects, and of nothing else. What the
// players win off each other's cards is between them, and a table played for a rate a card with no
// entry money at all costs the house nothing and earns it nothing.
export function houseFee(pot, feePercent) {
  if (!Number.isSafeInteger(pot)) throw new RangeError('Invalid settlement amount');
  if (!Number.isInteger(feePercent) || feePercent < 0 || feePercent > 100) throw new RangeError('Invalid fee percent');
  if (pot <= 0) return 0;
  return Number((BigInt(pot) * BigInt(feePercent)) / 100n);
}
