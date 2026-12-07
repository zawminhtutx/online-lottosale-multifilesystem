import { randomInt } from 'node:crypto';
import { blackjackValue } from './shan-blackjack.js';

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

// What the winning hand pays: two cards of one suit 2× and three 3×, and the same for one rank —
// a pair that stands pays 2× (၂+၂, ၃+၃, ၄+၄, ၇+၇, ၈+၈, ၉+၉: the pairs worth four points or more, since
// anything less has to draw) and three of a kind pays 3×. A pair of one suit is impossible — each
// physical card exists once — so the two readings never both apply. Two cards of one rank out of
// three (၈+၈+၅) pay 1×: the whole hand has to be of one rank or one suit.
export function handMultiplier(cards) {
  if (cards.length < 2) return 1;
  const oneSuit = cards.every((card) => card.suit === cards[0].suit);
  const oneRank = cards.every((card) => card.rank === cards[0].rank);
  return oneSuit || oneRank ? cards.length : 1;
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
// A blackjack (the agreed 18 / 19 pairs) beats any plain hand. Otherwise the points decide, and
// equal points are read in this order:
//
//   1. the shorter hand wins — two cards beat three, so ၁+၄ takes it from ၁+၂+၂;
//   2. hands of the same length go to the higher card — ၁+၄ beats ၂+၃;
//   3. and when the ranks match too, to the higher suit — စပိတ်, ဟက်, ဒေါင့်, ညှင်း.
export function compareHands(first, second) {
  const aBlackjack = blackjackValue(first);
  const bBlackjack = blackjackValue(second);
  if (aBlackjack !== null || bBlackjack !== null) {
    if (aBlackjack === null) return -1;
    if (bBlackjack === null) return 1;
    if (aBlackjack !== bBlackjack) return aBlackjack - bBlackjack;
    return compareCards(first, second);
  }
  const difference = points(first) - points(second);
  if (difference) return difference;
  // Fewer cards for the same points is the better hand.
  if (first.length !== second.length) return second.length - first.length;
  return compareCards(first, second);
}
