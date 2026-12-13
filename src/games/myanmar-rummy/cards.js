import { randomInt } from 'node:crypto';

export const RUMMY_RANKS = Object.freeze(['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A']);
export const RUMMY_SUITS = Object.freeze(['diamonds', 'clubs', 'hearts', 'spades']);
export const RUMMY_HAND_SIZE = 13;
export const RUMMY_MIN_PLAYERS = 3;
export const RUMMY_MAX_PLAYERS = 6;

// Compare faces, not physical card IDs: the two decks carry separate copies of each face.
export function sameRummyFace(first, second) {
  return Boolean(first && second && first.joker === false && second.joker === false &&
    first.rank === second.rank && first.suit === second.suit);
}

// IDs distinguish the two physical copies of a face and all four printed jokers.
export function createRummyDeck() {
  const cards = [];
  for (let deck = 0; deck < 2; deck += 1) {
    for (const suit of RUMMY_SUITS) for (const rank of RUMMY_RANKS) {
      cards.push({ id: `d${deck}:${suit}:${rank}`, rank, suit, joker: false });
    }
  }
  for (let i = 0; i < 4; i += 1) cards.push({ id: `joker:${i}`, joker: true, color: i < 2 ? 'red' : 'black' });
  return cards;
}

export function shuffleRummyDeck(cards = createRummyDeck()) {
  const shuffled = [...cards];
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

export function dealRummyRound(playerCount, deck = shuffleRummyDeck()) {
  if (!Number.isInteger(playerCount) || playerCount < RUMMY_MIN_PLAYERS || playerCount > RUMMY_MAX_PLAYERS) {
    throw new RangeError(`ပိုကာ requires ${RUMMY_MIN_PLAYERS} to ${RUMMY_MAX_PLAYERS} players`);
  }
  const expected = new Map(createRummyDeck().map((card) => [card.id, card]));
  if (!Array.isArray(deck) || deck.length !== 108 || new Set(deck.map((card) => card?.id)).size !== 108 ||
      deck.some((card) => {
        const original = expected.get(card.id);
        return !original || card.joker !== original.joker || card.rank !== original.rank ||
          card.suit !== original.suit || card.color !== original.color;
      })) {
    throw new RangeError('Invalid 108-card deck');
  }
  const hands = Array.from({ length: playerCount }, () => []);
  for (let n = 0; n < RUMMY_HAND_SIZE; n += 1) {
    for (let seat = 0; seat < playerCount; seat += 1) hands[seat].push(deck[n * playerCount + seat]);
  }
  const rest = deck.slice(RUMMY_HAND_SIZE * playerCount);
  // The upper indicator starts face up and can be taken only by the opening player. The lower
  // indicator is set aside for the whole round and is never part of the drawable stock.
  return { hands, discard: [rest[0]], lowerIndicator: rest[1], stock: rest.slice(2) };
}
