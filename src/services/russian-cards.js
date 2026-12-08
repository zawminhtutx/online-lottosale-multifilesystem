import { randomInt } from 'node:crypto';

// ရာရှင် (Russian / 13-card poker): the deck, the shuffle and the deal. Pure calculation only — no
// database, no wallet (test/russian-hands.test.js).
//
// It is the house's third game and shares no code with either of the other two. In particular it
// does NOT import ဘစ်ဂျူး's cards: there the ၂ is the highest card in the game, here it is the
// lowest, and sharing one RANKS array between them is how that becomes a bug in both
// (docs/russian-plan.md).

// Rank order, lowest first — ordinary poker order, ace high.
const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
// Suit order, lowest first: ဒေါင့် › ညှင်း › ဟက် › စပိတ်. Suits never decide a hand in this game — two
// hands of the same rank are a tie and nothing changes hands — so this is only for sorting a hand
// into an order a player can read.
const SUITS = ['diamonds', 'clubs', 'hearts', 'spades'];

export const CARDS_PER_HAND = 13;
export const MAX_PLAYERS = 4;
export const MIN_PLAYERS = 2;
// The three hands a player arranges their thirteen cards into, top first.
export const TIERS = Object.freeze([
  { tier: 'top', size: 3, label: 'အပေါ်' },
  { tier: 'middle', size: 5, label: 'အလယ်' },
  { tier: 'bottom', size: 5, label: 'အောက်' },
]);

export const RANK_ORDER = Object.freeze([...RANKS]);
export const SUIT_ORDER = Object.freeze([...SUITS]);

export const rankIndex = (rank) => RANKS.indexOf(rank);
export const suitIndex = (suit) => SUITS.indexOf(suit);

// One number per card, so a hand sorts in one step.
export const cardValue = (card) => rankIndex(card.rank) * 4 + suitIndex(card.suit);

export const isCard = (card) => Boolean(card) && rankIndex(card.rank) >= 0 && suitIndex(card.suit) >= 0;
export const sameCard = (a, b) => a.rank === b.rank && a.suit === b.suit;
export const cardKey = (card) => `${card.rank}${card.suit[0]}`;
export const ascending = (cards) => [...cards].sort((a, b) => cardValue(a) - cardValue(b));
export const descending = (cards) => [...cards].sort((a, b) => cardValue(b) - cardValue(a));

// Each physical card exists once. Fisher-Yates over Node's cryptographic RNG, as both other games'
// decks are shuffled — never Math.random, which is predictable from a handful of outputs.
export function shuffledDeck() {
  const deck = SUITS.flatMap((suit) => RANKS.map((rank) => ({ suit, rank })));
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

// Thirteen each, however many are playing: at a table of two or three the rest of the deck stays
// out of the game rather than swelling the hands, so a hand is always thirteen cards and the three
// tiers are always 3 + 5 + 5.
export function dealHands(playerCount, deck = shuffledDeck()) {
  if (!Number.isInteger(playerCount) || playerCount < MIN_PLAYERS || playerCount > MAX_PLAYERS) {
    throw new RangeError('ရာရှင် seats two to four players');
  }
  const hands = Array.from({ length: playerCount }, () => []);
  for (let round = 0; round < CARDS_PER_HAND; round += 1) {
    for (let seat = 0; seat < playerCount; seat += 1) hands[seat].push(deck[round * playerCount + seat]);
  }
  return hands.map(ascending);
}

// Whether `cards` are all in `hand`, counting duplicates: the check that a player has submitted
// cards they were actually dealt.
export function handHolds(hand, cards) {
  const pool = hand.map(cardKey);
  for (const card of cards) {
    if (!isCard(card)) return false;
    const at = pool.indexOf(cardKey(card));
    if (at < 0) return false;
    pool.splice(at, 1);
  }
  return true;
}

// Whether `cards` are exactly `hand`, in any order — a permutation and nothing else. This is the
// single most important check in the game: it is what stops a player submitting the ace of spades
// they were never dealt (services/russian-game.js).
export function isPermutationOf(hand, cards) {
  if (!Array.isArray(cards) || cards.length !== hand.length) return false;
  if (!cards.every(isCard)) return false;
  // No card twice, so thirteen cards cannot be the same card thirteen times over.
  if (new Set(cards.map(cardKey)).size !== cards.length) return false;
  return handHolds(hand, cards);
}
