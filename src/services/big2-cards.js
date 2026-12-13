import { randomInt } from 'node:crypto';

// Big 2 (ဘစ်ဂျူး / 大老二): the cards, what may be played, and which play beats which. Pure
// calculation only — no database, no wallet, so every rule here is tested on its own
// (test/big2-cards.test.js).
//
// It is not ရှမ်းကိုးမီး and shares nothing with it: there is no banker, cards are worth their rank
// rather than a points total, and a game ends when somebody has played their last card.

// Rank order, lowest first. The 2 is the highest card in the game, which is what names it.
const RANKS = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2'];
// Suit order, lowest first: ဒေါင့် (diamonds), ညှင်း (clubs), ဟက် (hearts), စပိတ် (spades). Two cards of
// the same rank are never equal, so no play is ever a draw.
const SUITS = ['diamonds', 'clubs', 'hearts', 'spades'];

export const CARDS_PER_HAND = 13;
export const MAX_PLAYERS = 4;
export const MIN_PLAYERS = 2;

export const rankIndex = (rank) => RANKS.indexOf(rank);
export const suitIndex = (suit) => SUITS.indexOf(suit);

// One number per card, so cards sort and compare in one step: rank first, suit to separate equals.
export const cardValue = (card) => rankIndex(card.rank) * 4 + suitIndex(card.suit);

export const isCard = (card) => Boolean(card) && rankIndex(card.rank) >= 0 && suitIndex(card.suit) >= 0;
export const sameCard = (a, b) => a.rank === b.rank && a.suit === b.suit;
export const ascending = (cards) => [...cards].sort((a, b) => cardValue(a) - cardValue(b));

// Each physical card exists once. Fisher-Yates over Node's cryptographic RNG, as the other game's
// deck does (services/shan-cards.js).
export function shuffledDeck() {
  const deck = SUITS.flatMap((suit) => RANKS.map((rank) => ({ suit, rank })));
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

// Thirteen cards each, however many are playing: at a table of two or three the rest of the deck
// stays out of the game rather than swelling the hands, so a hand is always the same size and the
// penalty a loser pays is on the same scale at every table.
export function dealHands(playerCount, deck = shuffledDeck()) {
  if (!Number.isInteger(playerCount) || playerCount < MIN_PLAYERS || playerCount > MAX_PLAYERS) {
    throw new RangeError('Big 2 seats two to four players');
  }
  const hands = Array.from({ length: playerCount }, () => []);
  for (let round = 0; round < CARDS_PER_HAND; round += 1) {
    for (let seat = 0; seat < playerCount; seat += 1) hands[seat].push(deck[round * playerCount + seat]);
  }
  return hands.map(ascending);
}

// ---------------------------------------------------------------- what a play is

// The five-card hands, weakest first. A stronger kind always beats a weaker one, whatever the cards.
export const FIVE_CARD_KINDS = ['straight', 'flush', 'full_house', 'four_of_a_kind', 'straight_flush'];

const counted = (cards) => {
  const byRank = new Map();
  for (const card of cards) byRank.set(card.rank, [...(byRank.get(card.rank) ?? []), card]);
  return [...byRank.entries()].sort((a, b) => b[1].length - a[1].length || rankIndex(b[0]) - rankIndex(a[0]));
};

// A straight runs ၃-၄-၅-၆-၇ up to ၁၀-J-Q-K-A, and the public high straight J-Q-K-A-၂ (the ၂ only as
// that top). A-၂-၃-၄-၅ and ၂-၃-၄-၅-၆ are not straights — the ၂ does not wrap, and it is not a low
// end. Every other five-card hand may hold a ၂ freely.
const straightRun = (cards) => {
  const sorted = ascending(cards);
  if (new Set(sorted.map((card) => card.rank)).size !== 5) return null;
  const ranks = sorted.map((card) => card.rank);
  // J-Q-K-A-2 sorts as J,Q,K,A,2 under Big Two order — the only legal straight that holds a 2.
  if (ranks[0] === 'J' && ranks[1] === 'Q' && ranks[2] === 'K' && ranks[3] === 'A' && ranks[4] === '2') {
    return sorted;
  }
  if (sorted.some((card) => card.rank === '2')) return null;
  for (let i = 1; i < 5; i += 1) {
    if (rankIndex(sorted[i].rank) - rankIndex(sorted[i - 1].rank) !== 1) return null;
  }
  return sorted;
};

// Reads a set of cards as a play, or says it is not one. The answer carries what the play is worth
// against another of its own size: `kind` for a five-card hand, and `high` the one card that decides
// it (services/big2-game.js compares two plays with `beats`).
export function readPlay(cards) {
  if (!Array.isArray(cards) || !cards.every(isCard)) return null;
  const unique = new Set(cards.map((card) => `${card.rank}:${card.suit}`));
  if (unique.size !== cards.length) return null;
  const sorted = ascending(cards);
  const highest = sorted[sorted.length - 1];
  if (cards.length === 1) return { size: 1, kind: 'single', high: highest, cards: sorted };
  if (cards.length === 2) {
    return sorted[0].rank === sorted[1].rank ? { size: 2, kind: 'pair', high: highest, cards: sorted } : null;
  }
  if (cards.length === 3) {
    return new Set(sorted.map((card) => card.rank)).size === 1
      ? { size: 3, kind: 'triple', high: highest, cards: sorted } : null;
  }
  if (cards.length !== 5) return null;

  const run = straightRun(sorted);
  const oneSuit = sorted.every((card) => card.suit === sorted[0].suit);
  if (run && oneSuit) return { size: 5, kind: 'straight_flush', high: run[4], cards: sorted };
  const groups = counted(sorted);
  // Four of a kind plays with any fifth card; the four decide it, so that card is only a passenger.
  if (groups[0][1].length === 4) return { size: 5, kind: 'four_of_a_kind', high: ascending(groups[0][1])[3], cards: sorted };
  if (groups[0][1].length === 3 && groups[1][1].length === 2) {
    return { size: 5, kind: 'full_house', high: ascending(groups[0][1])[2], cards: sorted };
  }
  if (oneSuit) return { size: 5, kind: 'flush', high: highest, cards: sorted };
  if (run) return { size: 5, kind: 'straight', high: run[4], cards: sorted };
  return null;
}

// Does `play` beat `against`? Only a play of the same number of cards can: a single answers a
// single, a pair a pair, five cards five cards. Among five-card hands the stronger kind wins
// outright, and two of a kind are separated by the card that decides each.
export function beats(play, against) {
  if (!play) return false;
  if (!against) return true; // nothing on the table: anything may be led
  if (play.size !== against.size) return false;
  if (play.size === 5) {
    const mine = FIVE_CARD_KINDS.indexOf(play.kind);
    const theirs = FIVE_CARD_KINDS.indexOf(against.kind);
    if (mine !== theirs) return mine > theirs;
  }
  return cardValue(play.high) > cardValue(against.high);
}

// The three of ဒေါင့် opens the first game of a room, and whoever holds it must play it in that
// first play. At a table of two or three the card may not have been dealt at all, and then the
// lowest card in play leads instead.
export const OPENING_CARD = { rank: '3', suit: 'diamonds' };
export const holdsOpeningCard = (hand) => hand.some((card) => sameCard(card, OPENING_CARD));

// Who leads the first game: whoever holds ၃ ဒေါင့်, or — where it was not dealt — whoever holds the
// lowest card of all. Hands are given in seat order and the answer is that seat's index.
export function openingSeat(hands) {
  const withCard = hands.findIndex(holdsOpeningCard);
  if (withCard >= 0) return withCard;
  let seat = 0;
  for (let i = 1; i < hands.length; i += 1) {
    if (cardValue(ascending(hands[i])[0]) < cardValue(ascending(hands[seat])[0])) seat = i;
  }
  return seat;
}

// Does this hand hold every card of the play? Cards are compared by rank and suit, so a client
// cannot play a card twice or one it was never dealt.
export function handHolds(hand, cards) {
  const left = [...hand];
  for (const card of cards) {
    const at = left.findIndex((held) => sameCard(held, card));
    if (at < 0) return false;
    left.splice(at, 1);
  }
  return true;
}

export const removeCards = (hand, cards) => {
  const left = [...hand];
  for (const card of cards) left.splice(left.findIndex((held) => sameCard(held, card)), 1);
  return left;
};
