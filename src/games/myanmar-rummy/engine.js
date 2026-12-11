import { dealRummyRound } from './cards.js';
import { rummyMeldInterpretations, validateRummyDeclaration } from './melds.js';

// Pure, in-memory transitions only. The future API must load, check revision and persist them in
// one database transaction; no wallet, worker, live endpoint or production activation exists yet.
export function newRummyRound({ players, rules, deck, now = Date.now() }) {
  if (!Array.isArray(players) || players.length < 3 || players.length > 5 ||
      players.some((id) => !Number.isSafeInteger(id) || id <= 0) || new Set(players).size !== players.length ||
      !Number.isSafeInteger(now)) {
    throw new RangeError('Invalid round participants or time');
  }
  // Explicit policies are required; never guess the owner's joker or pure-run settings.
  rummyMeldInterpretations([], rules);
  if (typeof rules.allowDiscardDrawn !== 'boolean') throw new RangeError('Explicit discard policy required');
  const dealt = dealRummyRound(players.length, deck);
  return {
    phase: 'turn_draw', revision: 0, players: [...players], active: [...players], turnUserId: players[0],
    deadlineMs: null, rules: structuredClone(rules),
    hands: Object.fromEntries(players.map((id, index) => [id, dealt.hands[index]])),
    stock: dealt.stock, discard: dealt.discard, muck: [], eliminated: [], winnerId: null,
    upperIndicator: structuredClone(dealt.discard[0]), lowerIndicator: structuredClone(dealt.lowerIndicator),
    lastDiscardBy: null, discardOwners: [null],
  };
}

function requireTurn(state, userId, phase, revision, now) {
  if (state.revision !== revision) throw new Error('stale_revision');
  if (state.phase !== phase || state.turnUserId !== userId || !state.active.includes(userId)) throw new Error('invalid_turn');
  if (!Number.isSafeInteger(now)) throw new Error('invalid_time');
}

function nextPlayer(state, userId) {
  const index = state.players.indexOf(userId);
  for (let offset = 1; offset <= state.players.length; offset += 1) {
    const next = state.players[(index + offset) % state.players.length];
    if (state.active.includes(next)) return next;
  }
  return null;
}

export function drawRummyCard(previous, { userId, source, revision, now = Date.now() }) {
  requireTurn(previous, userId, 'turn_draw', revision, now);
  if (!['stock', 'discard'].includes(source)) throw new Error('invalid_source');
  // The opening player can take the upper indicator; after that only the next player can take
  // the most recently discarded card. Older cards in the pile are never selectable.
  const opening = previous.revision === 0 && previous.players[0] === userId;
  const hasPlayerDiscard = previous.lastDiscardBy === undefined
    ? previous.revision > 0 && previous.discard.length > 0
    : previous.lastDiscardBy !== null;
  if (source === 'discard' && !opening && !hasPlayerDiscard) {
    throw new Error('discard_not_available');
  }
  const state = structuredClone(previous);
  if (!Array.isArray(state.discardOwners) || state.discardOwners.length !== state.discard.length) {
    state.discardOwners = state.discard.map((_, i) => i === state.discard.length - 1 ? state.lastDiscardBy ?? null : null);
  }
  if (source === 'stock' && state.stock.length === 0) {
    state.phase = 'scoring_pending';
    state.reason = 'stock_exhausted';
    state.deadlineMs = null;
    state.revision += 1;
    return state;
  }
  const drawn = source === 'stock' ? state.stock.pop() : state.discard.pop();
  if (source === 'discard') state.discardOwners.pop();
  if (!drawn) throw new Error('discard_empty');
  state.hands[userId].push(drawn);
  if (source === 'discard') state.lastDiscardBy = null;
  state.lastDraw = { id: drawn.id, source };
  state.phase = 'turn_discard';
  // Once a card is drawn, the player chooses and discards it in their own time.
  state.deadlineMs = null;
  state.revision += 1;
  return state;
}

export function discardRummyCard(previous, { userId, cardId, revision, now = Date.now() }) {
  requireTurn(previous, userId, 'turn_discard', revision, now);
  const state = structuredClone(previous);
  if (!Array.isArray(state.discardOwners) || state.discardOwners.length !== state.discard.length) {
    state.discardOwners = state.discard.map((_, i) => i === state.discard.length - 1 ? state.lastDiscardBy ?? null : null);
  }
  const index = state.hands[userId].findIndex((card) => card.id === cardId);
  if (index < 0) throw new Error('card_not_owned');
  if (!state.rules.allowDiscardDrawn && state.lastDraw?.source === 'discard' && state.lastDraw.id === cardId) {
    throw new Error('cannot_return_drawn_discard');
  }
  state.discard.push(state.hands[userId].splice(index, 1)[0]);
  state.discardOwners.push(userId);
  state.discardEvents = [...(state.discardEvents ?? []), {
    revision: state.revision + 1, userId, card: structuredClone(state.discard.at(-1)),
  }].slice(-100);
  state.lastDiscardBy = userId;
  state.lastDraw = null;
  // The player may declare after drawing the last stock card. Once they discard instead,
  // the exhausted round ends without a winner; the discard pile is never recycled.
  if (state.stock.length === 0) {
    state.phase = 'scoring_pending';
    state.reason = 'stock_exhausted';
    state.turnUserId = null;
    state.deadlineMs = null;
    state.revision += 1;
    return state;
  }
  state.turnUserId = nextPlayer(state, userId);
  state.phase = 'turn_draw';
  state.deadlineMs = null;
  state.revision += 1;
  return state;
}

// No autonomous worker is connected yet. Calling code must select the approved timeout policy.
export function advanceRummyTimeout(previous, { revision }) {
  if (previous.revision !== revision) throw new Error('stale_revision');
  return previous; // Turns have no deadline; disconnect recovery is handled separately.
}

export function declareRummy(previous, { userId, discardId, groups, revision, now = Date.now() }) {
  requireTurn(previous, userId, 'turn_discard', revision, now);
  const declaration = validateRummyDeclaration({ handIds: previous.hands[userId].map((card) => card.id),
    discardId, groups, rules: previous.rules });
  if (declaration.status === 'malformed') throw new Error('malformed_declaration');
  const state = structuredClone(previous);
  const index = state.hands[userId].findIndex((card) => card.id === discardId);
  state.muck.push(state.hands[userId].splice(index, 1)[0]);
  state.revision += 1;
  if (declaration.status === 'valid') {
    state.phase = 'scoring_pending';
    state.winnerId = userId;
    state.winningGroups = structuredClone(groups);
    state.deadlineMs = null;
    return state;
  }
  state.active = state.active.filter((id) => id !== userId);
  state.eliminated.push(userId);
  // A wrong show ends the entire round immediately; no other player takes another turn.
  state.phase = 'scoring_pending';
  state.reason = 'wrong_show';
  state.wrongShowBy = userId;
  state.wrongShowGroups = structuredClone(groups);
  state.turnUserId = null;
  state.deadlineMs = null;
  return state;
}

// Redacted snapshot: no other hand, stock order, face-down discards or undealt card identities.
export function viewRummyRound(state, userId, now = Date.now()) {
  if (!state.players.includes(userId)) throw new Error('not_a_participant');
  const playerDiscards = {};
  if (Array.isArray(state.discardOwners) && state.discardOwners.length === state.discard.length) {
    state.discard.forEach((card, index) => {
      const owner = state.discardOwners[index];
      if (owner != null) playerDiscards[owner] = structuredClone(card);
    });
  } else if (state.lastDiscardBy != null && state.discard.length) {
    playerDiscards[state.lastDiscardBy] = structuredClone(state.discard.at(-1));
  }
  return {
    phase: state.phase, revision: state.revision, players: [...state.players], active: [...state.active],
    turnUserId: state.turnUserId, deadlineMs: null, serverNowMs: now,
    myHand: structuredClone(state.hands[userId]), stockCount: state.stock.length,
    discardTop: structuredClone(state.discard.at(-1) ?? null), discardCount: state.discard.length,
    lastDiscardBy: state.lastDiscardBy ?? null,
    playerDiscards,
    discardEvents: structuredClone(state.discardEvents ?? []),
    hasPlayerDiscard: state.lastDiscardBy === undefined ? state.revision > 0 && state.discard.length > 0 : state.lastDiscardBy !== null,
    canTakeDiscard: state.phase === 'turn_draw' && state.turnUserId === userId && state.discard.length > 0 &&
      (state.revision === 0 && state.players[0] === userId ||
       (state.lastDiscardBy === undefined ? state.revision > 0 : state.lastDiscardBy !== null)),
    handCounts: Object.fromEntries(state.players.map((id) => [id, state.hands[id].length])),
    eliminated: [...state.eliminated], winnerId: state.winnerId,
    indicators: state.upperIndicator && state.lowerIndicator
      ? { upper: structuredClone(state.upperIndicator), lower: structuredClone(state.lowerIndicator) } : null,
  };
}
