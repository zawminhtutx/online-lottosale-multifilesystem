import { randomInt } from 'node:crypto';

// ဘူကြီး deck helpers. Pure calculation — no database.

export const RANKS = Object.freeze(['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K']);
export const SUITS = Object.freeze(['diamonds', 'clubs', 'hearts', 'spades']);
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 6;
export const CARDS_PER_HAND = 5;

export const isCard = (card) => Boolean(card)
  && RANKS.includes(card.rank)
  && SUITS.includes(card.suit);

export const sameCard = (a, b) => a.rank === b.rank && a.suit === b.suit;

export const cardKey = (card) => `${card.rank}:${card.suit}`;

export function shuffledDeck() {
  const deck = SUITS.flatMap((suit) => RANKS.map((rank) => ({ suit, rank })));
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

// Four cards each first (1 face-up top slot + 3 bottom), then a fifth later.
export function dealFour(playerCount, deck = shuffledDeck()) {
  if (!Number.isInteger(playerCount) || playerCount < MIN_PLAYERS || playerCount > MAX_PLAYERS) {
    throw new RangeError('ဘူကြီး seats two to six players');
  }
  const hands = Array.from({ length: playerCount }, () => []);
  for (let round = 0; round < 4; round += 1) {
    for (let seat = 0; seat < playerCount; seat += 1) {
      hands[seat].push(deck[round * playerCount + seat]);
    }
  }
  const next = 4 * playerCount;
  return { hands, deck: deck.slice(next) };
}

export function dealFifth(hands, deck) {
  const next = [...deck];
  const withFifth = hands.map((hand) => {
    const card = next.shift();
    if (!card) throw new RangeError('Deck exhausted');
    return [...hand, card];
  });
  return { hands: withFifth, deck: next };
}

export function isPermutationOf(cards, ofHand) {
  if (!Array.isArray(cards) || cards.length !== ofHand.length) return false;
  const left = ofHand.map(cardKey);
  for (const card of cards) {
    const at = left.indexOf(cardKey(card));
    if (at < 0) return false;
    left.splice(at, 1);
  }
  return left.length === 0;
}
