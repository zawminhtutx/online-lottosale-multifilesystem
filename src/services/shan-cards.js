import { randomInt } from 'node:crypto';
import { blackjackValue } from './shan-blackjack.js';
import { defaultShanRates, normalizeShanRates } from './shan-rates.js';

const ranks = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const suits = ['clubs', 'diamonds', 'hearts', 'spades'];

// Each physical card exists once. Fisher-Yates uses Node's cryptographic RNG.
export function shuffledDeck() {
  const deck = suits.flatMap((suit) => ranks.map((rank) => ({ suit, rank })));
  for (let i = deck.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

export function points(cards) {
  return cards.reduce((sum, card) => sum + (card.rank === 'A' ? 1 :
    ['10', 'J', 'Q', 'K'].includes(card.rank) ? 0 : Number(card.rank)), 0) % 10;
}

// What the winning hand pays (public table odds). Rates come from admin settings
// (services/shan-rates.js); defaults match the classic house table:
//   • two of one suit, or a standing pair → pair_times (2×)
//   • two of one rank inside a three-card hand (၈+၈+၅) → pair_times
//   • three of one suit → three_suit_times (3×)
//   • three of one rank (၃လုံးတူ) → trips_times (5×)
// A pair of one suit is impossible — each physical card exists once — so suit and rank readings
// never stack. Every bet reserves the highest configured အဆ up front.
export function handMultiplier(cards, rates = defaultShanRates) {
  const odds = normalizeShanRates(rates);
  if (cards.length < 2) return 1;
  const oneRank = cards.every((card) => card.rank === cards[0].rank);
  if (oneRank && cards.length === 3) return odds.trips_times;
  if (oneRank && cards.length === 2) return odds.pair_times;
  const oneSuit = cards.every((card) => card.suit === cards[0].suit);
  if (oneSuit) return cards.length === 3 ? odds.three_suit_times : odds.pair_times;
  if (cards.length === 3) {
    const byRank = new Map();
    for (const card of cards) byRank.set(card.rank, (byRank.get(card.rank) ?? 0) + 1);
    if ([...byRank.values()].some((count) => count >= 2)) return odds.pair_times;
  }
  return 1;
}

export function isTrips(cards) {
  return Array.isArray(cards) && cards.length === 3 && cards.every((card) => card.rank === cards[0].rank);
}

// Cards highest first: by rank in the order A, K, Q, J, 10 … 2, and a tie on rank by suit
// (စပိတ်, ဟက်, ဒေါင့်, ညှင်း — spade, heart, diamond, club).
const descending = (cards) => [...cards].sort((a, b) =>
  ranks.indexOf(b.rank) - ranks.indexOf(a.rank) || suits.indexOf(b.suit) - suits.indexOf(a.suit));

// Equal points in hands of the same length are settled by the cards themselves: the higher card
// wins — A, K, Q, J, 10 … — and when every rank matches, the higher suit does (၂+၃ against ၂+၃ goes
// to whoever holds the better suit). Hands of different lengths never reach here: the shorter one
// has already won (see compareHands).
function compareCards(first, second) {
  const a = descending(first);
  const b = descending(second);
  const depth = Math.min(a.length, b.length);
  for (let i = 0; i < depth; i += 1) {
    const byRank = ranks.indexOf(a[i].rank) - ranks.indexOf(b[i].rank);
    if (byRank) return byRank;
  }
  for (let i = 0; i < depth; i += 1) {
    const bySuit = suits.indexOf(a[i].suit) - suits.indexOf(b[i].suit);
    if (bySuit) return bySuit;
  }
  return 0;
}

// A positive result means the first hand wins; a negative result means the second wins.
//
// Ranking order:
//   1. a blackjack (the agreed 18 / 19 pairs) beats everything else;
//   2. ၃လုံးတူ (three of a kind) beats any plain points hand;
//   3. otherwise the points decide, and equal points are read as:
//        • the shorter hand wins — two cards beat three, so ၁+၄ takes it from ၁+၂+၂;
//        • hands of the same length go to the higher card — ၁+၄ beats ၂+၃;
//        • and when the ranks match too, to the higher suit — စပိတ်, ဟက်, ဒေါင့်, ညှင်း.
export function compareHands(first, second) {
  const aBlackjack = blackjackValue(first);
  const bBlackjack = blackjackValue(second);
  if (aBlackjack !== null || bBlackjack !== null) {
    if (aBlackjack === null) return -1;
    if (bBlackjack === null) return 1;
    if (aBlackjack !== bBlackjack) return aBlackjack - bBlackjack;
    return compareCards(first, second);
  }
  const aTrips = isTrips(first);
  const bTrips = isTrips(second);
  if (aTrips || bTrips) {
    if (!bTrips) return 1;
    if (!aTrips) return -1;
    return compareCards(first, second);
  }
  const difference = points(first) - points(second);
  if (difference) return difference;
  // Fewer cards for the same points is the better hand.
  if (first.length !== second.length) return second.length - first.length;
  return compareCards(first, second);
}
