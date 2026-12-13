import { sameRummyFace } from './cards.js';

function sameRummyRank(first, second) {
  return Boolean(first && second && first.joker === false && second.joker === false && first.rank === second.rank);
}

function feedClearKey(feederId, rank) {
  return `${feederId}:${rank}`;
}

function playerAbove(state, userId) {
  const seat = state.players.indexOf(userId);
  return state.players[(seat - 1 + state.players.length) % state.players.length];
}

function playerBelow(state, userId) {
  const seat = state.players.indexOf(userId);
  return state.players[(seat + 1) % state.players.length];
}

// The eater's exact physical card is public knowledge from the discard pile. Track it until it
// leaves their hand; card IDs distinguish the two copies of an otherwise identical face.
export function rememberRummyEat(state, userId, card) {
  state.eatenCards ??= {};
  state.eatenCards[userId] ??= [];
  state.eatenCards[userId].push({ id: card.id, locked: true });
  // Re-arm the rank feed block for the seat above this eater.
  if (card && card.joker === false) {
    state.feedRankCleared ??= {};
    delete state.feedRankCleared[feedClearKey(playerAbove(state, userId), card.rank)];
  }
}

export function unlockMatchingRummyEat(state, userId, drawn, source) {
  if (source !== 'stock') return;
  const hand = state.hands[userId];
  for (const eaten of state.eatenCards?.[userId] ?? []) {
    const original = hand.find(card => card.id === eaten.id);
    if (original && original.id !== drawn.id && sameRummyFace(original, drawn)) eaten.locked = false;
  }
}

// When the lower seat discards any card of rank R, the upper seat may discard every R again.
export function clearFeedRankOnDiscard(state, discarderId, card) {
  if (!card || card.joker !== false) return;
  state.feedRankCleared ??= {};
  state.feedRankCleared[feedClearKey(playerAbove(state, discarderId), card.rank)] = true;
}

function baseRestriction(state, userId, card) {
  if (!card || !state.hands[userId]?.some(item => item.id === card.id)) return 'card_not_owned';
  if ((state.eatenCards?.[userId] ?? []).some(eaten => eaten.id === card.id && eaten.locked)) return 'cannot_return_eaten_card';
  if (card.joker === false) {
    const below = playerBelow(state, userId);
    const eatenBelow = state.eatenCards?.[below] ?? [];
    const cleared = state.feedRankCleared?.[feedClearKey(userId, card.rank)];
    if (!cleared && eatenBelow.some(eaten => {
      const held = state.hands[below]?.find(item => item.id === eaten.id);
      return held && sameRummyRank(held, card);
    })) return 'cannot_feed_below';
  }
  return null;
}

export function canDiscardRummyPair(state, userId, first, second) {
  return first?.id !== second?.id && sameRummyFace(first, second) &&
    [first, second].every(card => !baseRestriction(state, userId, card));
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
