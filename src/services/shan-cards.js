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

function highestCard(cards) {
  return [...cards].sort((a, b) =>
    suits.indexOf(b.suit) - suits.indexOf(a.suit) || ranks.indexOf(b.rank) - ranks.indexOf(a.rank))[0];
}

// A positive result means the first hand wins; a negative result means the second wins.
export function compareHands(first, second) {
  const aBlackjack = blackjackValue(first);
  const bBlackjack = blackjackValue(second);
  if (aBlackjack !== null || bBlackjack !== null) {
    if (aBlackjack === null) return -1;
    if (bBlackjack === null) return 1;
    if (aBlackjack !== bBlackjack) return aBlackjack - bBlackjack;
    const senior = (hand) => Math.max(...hand.map((card) => ranks.indexOf(card.rank)));
    const difference = senior(first) - senior(second);
    if (difference) return difference;
  } else {
    const difference = points(first) - points(second);
    if (difference) return difference;
    if (first.length !== second.length) return second.length - first.length;
  }
  const a = highestCard(first);
  const b = highestCard(second);
  return suits.indexOf(a.suit) - suits.indexOf(b.suit) || ranks.indexOf(a.rank) - ranks.indexOf(b.rank);
}
