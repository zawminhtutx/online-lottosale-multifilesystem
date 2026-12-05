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

export function sameSuitMultiplier(cards) {
  return cards.length >= 2 && cards.every((card) => card.suit === cards[0].suit)
    ? cards.length : 1;
}

// Cards highest first: by rank in the order A, K, Q, J, 10 … 2, and a tie on rank by suit
// (spade, heart, diamond, club).
const descending = (cards) => [...cards].sort((a, b) =>
  ranks.indexOf(b.rank) - ranks.indexOf(a.rank) || suits.indexOf(b.suit) - suits.indexOf(a.suit));

// Equal points are settled by the cards themselves, whether a hand holds two or three of them:
// the higher card wins — A, K, Q, J, 10 … — and when every rank matches, the higher suit does.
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

// A positive result means the first hand wins; a negative result means the second wins. A blackjack
// (the agreed 18 / 19 pairs) beats any plain hand; otherwise the points decide, and equal points go
// to the better cards. The number of cards is never itself a reason to win.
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
  return compareCards(first, second);
}
