import { z } from 'zod';
import { createRummyDeck, RUMMY_RANKS, RUMMY_SUITS } from './cards.js';

// This module records which faces are designated လုံးဖဲ; it deliberately assigns no wild-card,
// scoring or payment effect until the rule is confirmed. A chosen face covers both deck copies.
const faceSchema = z.object({ rank: z.enum(RUMMY_RANKS), suit: z.enum(RUMMY_SUITS) }).strict();
const facesSchema = z.array(faceSchema).max(52).superRefine((faces, ctx) => {
  if (new Set(faces.map((card) => `${card.rank}:${card.suit}`)).size !== faces.length) {
    ctx.addIssue({ code: 'custom', message: 'Duplicate လုံးဖဲ face' });
  }
});

export const DEFAULT_LONE_CARDS = Object.freeze({
  faces: Object.freeze([Object.freeze({ rank: '7', suit: 'diamonds' }), Object.freeze({ rank: 'A', suit: 'spades' })]),
  includeJokers: true,
});

const selectionSchema = z.object({ faces: facesSchema, includeJokers: z.boolean() }).strict();
const policySchema = z.object({ allowedFaces: facesSchema, allowJokers: z.boolean() }).strict();

export function validateLoneCardSelection(selection, policy) {
  const chosen = selectionSchema.parse(selection);
  const allowed = policySchema.parse(policy);
  const faceKeys = new Set(allowed.allowedFaces.map((card) => `${card.rank}:${card.suit}`));
  if (chosen.faces.some((card) => !faceKeys.has(`${card.rank}:${card.suit}`))) {
    throw new RangeError('Room လုံးဖဲ must be allowed by the admin');
  }
  if (chosen.includeJokers && !allowed.allowJokers) throw new RangeError('Jokers are not allowed as လုံးဖဲ');
  return chosen;
}

export function isLoneCard(card, selection) {
  const chosen = selectionSchema.parse(selection);
  if (card?.joker === true) return chosen.includeJokers;
  return chosen.faces.some((item) => item.rank === card?.rank && item.suit === card?.suit);
}

// Identical natural faces or same-color printed jokers form one pair worth three units. A single
// unpaired လုံးဖဲ is one unit. Physical IDs and colors are resolved from the authoritative deck.
export function countLoneCardUnits(cardIds, selection) {
  const chosen = selectionSchema.parse(selection);
  const deck = new Map(createRummyDeck().map((card) => [card.id, card]));
  if (!Array.isArray(cardIds) || cardIds.length > 14 || new Set(cardIds).size !== cardIds.length ||
      cardIds.some((id) => !deck.has(id))) throw new RangeError('Invalid လုံးဖဲ cards');
  const counts = new Map();
  for (const id of cardIds) {
    const card = deck.get(id);
    if (!isLoneCard(card, chosen)) continue;
    const key = card.joker ? `joker:${card.color}` : `${card.rank}:${card.suit}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.values()].reduce((total, count) => total + (count === 2 ? 3 : count), 0);
}

// The exposed indicator cards add their own units on top of the configured lone cards. Physical
// ownership is counted once even if both indicators show the same face; jokers match by color.
export function countIndicatorLoneUnits(cardIds, upperIndicator, lowerIndicator) {
  const deck = new Map(createRummyDeck().map((card) => [card.id, card]));
  if (!Array.isArray(cardIds) || cardIds.length > 14 || new Set(cardIds).size !== cardIds.length ||
      cardIds.some((id) => !deck.has(id)) || !deck.has(upperIndicator?.id) || !deck.has(lowerIndicator?.id) ||
      upperIndicator.id === lowerIndicator.id) throw new RangeError('Invalid indicator cards');
  const key = (card) => card.joker ? `joker:${card.color}` : `${card.rank}:${card.suit}`;
  const faces = new Set([key(deck.get(upperIndicator.id)), key(deck.get(lowerIndicator.id))]);
  const count = cardIds.filter((id) => faces.has(key(deck.get(id)))).length;
  return count + Math.floor(count / 2);
}

// One rate per လုံးဖဲ unit; pair equivalence and payment direction require separate confirmation.
export function validateLoneCardRate(pointsPerUnit, { maxPoints } = {}) {
  if (!Number.isSafeInteger(maxPoints) || maxPoints < 0) throw new RangeError('Admin rate ceiling is required');
  return z.number().int().min(0).max(maxPoints).parse(pointsPerUnit);
}

// Pure pairwise ledger: each unequal pair transfers the difference in units times the room rate.
// Unit calculation, participant eligibility and wallet movements are separate explicit steps.
export function settleLoneCardUnits(players, pointsPerUnit) {
  if (!Array.isArray(players) || players.length < 3 || players.length > 5 ||
      !Number.isSafeInteger(pointsPerUnit) || pointsPerUnit < 0 ||
      players.some((player) => !Number.isSafeInteger(player?.userId) || player.userId <= 0 ||
        !Number.isSafeInteger(player?.units) || player.units < 0) ||
      new Set(players.map((player) => player.userId)).size !== players.length) {
    throw new RangeError('Invalid လုံးဖဲ settlement');
  }
  const totals = new Map(players.map(({ userId }) => [userId, 0]));
  const transfers = [];
  for (let i = 0; i < players.length; i += 1) {
    for (let j = i + 1; j < players.length; j += 1) {
      const a = players[i];
      const b = players[j];
      const difference = a.units - b.units;
      if (difference === 0) continue;
      const points = Math.abs(difference) * pointsPerUnit;
      const from = difference > 0 ? b.userId : a.userId;
      const to = difference > 0 ? a.userId : b.userId;
      if (!Number.isSafeInteger(points) || !Number.isSafeInteger(totals.get(from) - points) ||
          !Number.isSafeInteger(totals.get(to) + points)) throw new RangeError('လုံးဖဲ amount exceeds safe range');
      totals.set(from, totals.get(from) - points);
      totals.set(to, totals.get(to) + points);
      transfers.push({ from, to, points });
    }
  }
  return { transfers, balances: players.map(({ userId }) => ({ userId, delta: totals.get(userId) })) };
}
