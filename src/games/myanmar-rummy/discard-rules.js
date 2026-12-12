import { sameRummyFace } from './cards.js';

// The eater's exact physical card is public knowledge from the discard pile. Track it until it
// leaves their hand; card IDs distinguish the two copies of an otherwise identical face.
export function rememberRummyEat(state, userId, card) {
  state.eatenCards ??= {};
  state.eatenCards[userId] ??= [];
  state.eatenCards[userId].push({ id: card.id, locked: true });
}

export function unlockMatchingRummyEat(state, userId, drawn, source) {
  if (source !== 'stock') return;
  const hand = state.hands[userId];
  for (const eaten of state.eatenCards?.[userId] ?? []) {
    const original = hand.find(card => card.id === eaten.id);
    if (original && original.id !== drawn.id && sameRummyFace(original, drawn)) eaten.locked = false;
  }
}

function baseRestriction(state, userId, card) {
  if (!card || !state.hands[userId]?.some(item => item.id === card.id)) return 'card_not_owned';
  if ((state.eatenCards?.[userId] ?? []).some(eaten => eaten.id === card.id && eaten.locked)) return 'cannot_return_eaten_card';
  const seat = state.players.indexOf(userId);
  const below = state.players[(seat + 1) % state.players.length];
  const eatenBelow = state.eatenCards?.[below] ?? [];
  if (eatenBelow.some(eaten => {
    const held = state.hands[below]?.find(item => item.id === eaten.id);
    return held && sameRummyFace(held, card);
  })) return 'cannot_feed_below';
  return null;
}

export function canDiscardRummyPair(state, userId, first, second) {
  return first?.id !== second?.id && sameRummyFace(first, second) &&
    [first, second].every(card => {
      const reason = baseRestriction(state, userId, card);
      return reason !== 'card_not_owned' && reason !== 'cannot_return_eaten_card';
    });
}

// Only if neither a legal single nor a legal pair exists may a restricted card be discarded.
export function rummyDiscardRestriction(state, userId, card) {
  const restriction = baseRestriction(state, userId, card);
  if (!restriction || restriction === 'card_not_owned') return restriction;
  const hand = state.hands[userId] ?? [];
  if (hand.some(item => !baseRestriction(state, userId, item))) return restriction;
  for (let i = 0; i < hand.length; i++) {
    for (let j = i + 1; j < hand.length; j++) {
      if (canDiscardRummyPair(state, userId, hand[i], hand[j])) return restriction;
    }
  }
  return null;
}

export function forgetRummyDiscards(state, userId, ids) {
  if (state.eatenCards?.[userId]) state.eatenCards[userId] = state.eatenCards[userId].filter(eaten => !ids.includes(eaten.id));
}
