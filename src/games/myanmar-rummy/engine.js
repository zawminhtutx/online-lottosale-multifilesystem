import { dealRummyRound, RUMMY_MAX_PLAYERS, RUMMY_MIN_PLAYERS, shuffleRummyDeck } from './cards.js';
import { findCompleteRummyHand, rummyMeldInterpretations, suggestRummyDeclaration, validateRummyDeclaration } from './melds.js';
import { canDiscardRummyPair, clearFeedRankOnDiscard, forgetRummyDiscards, rememberRummyEat, rummyDiscardRestriction, unlockMatchingRummyEat } from './discard-rules.js';
import { sameRummyFace } from './cards.js';

// Pure, in-memory transitions only. The future API must load, check revision and persist them in
// one database transaction; no wallet, worker, live endpoint or production activation exists yet.
export function newRummyRound({ players, rules, deck, now = Date.now() }) {
  if (!Array.isArray(players) || players.length < RUMMY_MIN_PLAYERS || players.length > RUMMY_MAX_PLAYERS ||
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

// A public single discard belongs only to the next active seat, including D → A.
export function canTakeRummyDiscard(state, userId) {
  if (state.phase !== 'turn_draw' || state.turnUserId !== userId || !state.discard.length) return false;
  if (state.revision === 0 && state.players[0] === userId) return true;
  const owner = state.lastDiscardBy === undefined ? state.discardOwners?.at(-1) : state.lastDiscardBy;
  if (!(owner != null && state.players.includes(owner) && nextPlayer(state, owner) === userId)) return false;
  // လေးချပ်မြှောက် — eating the 4th of a rank from the seat above is win-only.
  const top = state.discard.at(-1);
  if (isFourCardRaiseTake(state, userId, top) && !pairCanWin(state, userId, top)) return false;
  return true;
}

/** Already holding 3 of this rank; taking the discard would make a 4-set (လေးချပ်မြှောက်). */
export function isFourCardRaiseTake(state, userId, card) {
  if (!card || card.joker !== false || !card.rank) return false;
  const hand = state.hands[userId] ?? [];
  let same = 0;
  for (const item of hand) {
    if (item && item.joker === false && item.rank === card.rank) same += 1;
  }
  return same >= 3;
}

function pairCanWin(state, userId, card) {
  try {
    const hand = state.hands[userId];
    if (!Array.isArray(hand) || !card?.id) return false;
    if (hand.length === 12) {
      return findCompleteRummyHand([...hand.map(item => item.id), card.id], state.rules).status === 'found';
    }
    if (hand.length !== 13) return false;
    const candidate = structuredClone(state);
    candidate.hands[userId].push(card);
    rememberRummyEat(candidate, userId, card);
    for (const item of hand) {
      if (rummyDiscardRestriction(candidate, userId, item)) continue;
      const found = suggestRummyDeclaration(
        candidate.hands[userId].map(value => value.id),
        state.rules,
        { onlyDiscardId: item.id },
      );
      if (found.status === 'found') return true;
    }
    return false;
  } catch {
    // Pair-win search must never 500 the table snapshot / bot turn.
    return false;
  }
}

export function rummyPairChoices(state, userId) {
  if (state.phase !== 'turn_draw' || state.turnUserId !== userId) return [];
  return (state.pairDiscards ?? []).filter(pair => pair.recipient === userId).flatMap(pair => {
    const cards = pair.ids.map(id => state.discard.find(card => card.id === id)).filter(Boolean);
    if (!cards.length) return [];
    // လေးချပ်မြှောက် စားဖဲ — နိုင်မှသာ။ အခြားတွဲဖဲက တစ်ပတ်လည် / နိုင်မှ။
    const raise = isFourCardRaiseTake(state, userId, cards[0]);
    const canWin = pairCanWin(state, userId, cards[0]);
    const available = raise ? canWin : (pair.ready || canWin);
    return cards.map(card => ({
      card: structuredClone(card),
      owner: pair.owner,
      available,
      winningOnly: raise || !pair.ready,
      fourCardRaise: raise,
    }));
  });
}

/** Last throw still sitting on the discard pile, per seat (1 card or a matching pair). */
function seatOpenDiscards(state) {
  const result = {};
  const events = state.discardEvents ?? [];
  for (const playerId of state.players) {
    let lastRevision = null;
    for (let i = events.length - 1; i >= 0; i -= 1) {
      if (events[i].userId !== playerId) continue;
      if (lastRevision == null) lastRevision = events[i].revision;
      if (events[i].revision !== lastRevision) break;
    }
    if (lastRevision == null) continue;
    const cards = events
      .filter(event => event.userId === playerId && event.revision === lastRevision)
      .map(event => state.discard.find(card => card.id === event.card?.id))
      .filter(Boolean)
      .map(card => structuredClone(card));
    if (cards.length) result[playerId] = cards;
  }
  return result;
}

/** Eaten (စား) cards remain in hand but are public — everyone saw them leave the discard pile. */
function seatEatenCards(state) {
  const result = {};
  for (const playerId of state.players) {
    const cards = (state.eatenCards?.[playerId] ?? [])
      .map(eaten => state.hands[playerId]?.find(card => card.id === eaten.id))
      .filter(Boolean)
      .map(card => structuredClone(card));
    if (cards.length) result[playerId] = cards;
  }
  return result;
}

export function drawRummyCard(previous, { userId, source, discardId, revision, now = Date.now() }) {
  requireTurn(previous, userId, 'turn_draw', revision, now);
  if (!['stock', 'discard'].includes(source)) throw new Error('invalid_source');
  if (source !== 'discard' && discardId !== undefined) throw new Error('invalid_source');
  // The opening player can take the upper indicator; after that only the next player can take
  // the most recently discarded card. Older cards in the pile are never selectable.
  const special = previous.rules.specialDiscardVersion === 1;
  const pair = special && discardId ? rummyPairChoices(previous, userId).find(item => item.card.id === discardId && item.available) : null;
  if (source === 'discard' && discardId && !pair && discardId !== previous.discard.at(-1)?.id) throw new Error('discard_not_available');
  if (source === 'discard' && !pair && !canTakeRummyDiscard(previous, userId)) {
    const top = previous.discard.at(-1);
    if (top && isFourCardRaiseTake(previous, userId, top) && !pairCanWin(previous, userId, top)) {
      throw new Error('four_card_raise_win_only');
    }
    throw new Error('discard_not_available');
  }
  if (source === 'discard' && discardId && !pair && (previous.pairDiscards ?? []).some(item => item.ids.includes(discardId))) throw new Error('discard_not_available');
  const state = structuredClone(previous);
  if (!Array.isArray(state.discardOwners) || state.discardOwners.length !== state.discard.length) {
    state.discardOwners = state.discard.map((_, i) => i === state.discard.length - 1 ? state.lastDiscardBy ?? null : null);
  }
  if (source === 'stock' && state.stock.length === 0 && !recycleRummyStock(state)) {
    state.phase = 'scoring_pending';
    state.reason = 'stock_exhausted';
    state.deadlineMs = null;
    state.revision += 1;
    return state;
  }
  const discardIndex = source === 'discard' ? (pair ? state.discard.findIndex(card => card.id === pair.card.id) : state.discard.length - 1) : -1;
  const drawn = source === 'stock' ? state.stock.pop() : state.discard.splice(discardIndex, 1)[0];
  if (source === 'discard') state.discardOwners.splice(discardIndex, 1);
  if (!drawn) throw new Error('discard_empty');
  state.hands[userId].push(drawn);
  if (special && source === 'discard') rememberRummyEat(state, userId, drawn);
  if (special) unlockMatchingRummyEat(state, userId, drawn, source);
  if (source === 'discard' && !pair) state.lastDiscardBy = null;
  if (pair) {
    for (const bundle of state.pairDiscards ?? []) bundle.ids = bundle.ids.filter(id => id !== drawn.id);
    state.pairDiscards = (state.pairDiscards ?? []).filter(bundle => bundle.ids.length);
  }
  state.lastDraw = { id: drawn.id, source };
  state.phase = 'turn_discard';
  if (special && state.skipDiscard?.[userId]) {
    delete state.skipDiscard[userId];
    for (const bundle of state.pairDiscards ?? []) if (bundle.owner === userId) bundle.ready = true;
    state.turnUserId = nextPlayer(state, userId);
    state.phase = 'turn_draw';
    state.lastDraw = null;
    // The previous single discard was offered to this seat only; it cannot pass to the next one.
    state.lastDiscardBy = null;
  }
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
  const restriction = state.rules.specialDiscardVersion === 1 ? rummyDiscardRestriction(state, userId, state.hands[userId][index]) : null;
  if (restriction) throw new Error(restriction);
  if (state.rules.specialDiscardVersion !== 1 && !state.rules.allowDiscardDrawn && state.lastDraw?.source === 'discard' && state.lastDraw.id === cardId) {
    throw new Error('cannot_return_drawn_discard');
  }
  state.discard.push(state.hands[userId].splice(index, 1)[0]);
  if (state.rules.specialDiscardVersion === 1) {
    forgetRummyDiscards(state, userId, [cardId]);
    clearFeedRankOnDiscard(state, userId, state.discard.at(-1));
  }
  state.discardOwners.push(userId);
  state.discardEvents = [...(state.discardEvents ?? []), {
    revision: state.revision + 1, userId, card: structuredClone(state.discard.at(-1)),
  }].slice(-100);
  state.lastDiscardBy = userId;
  state.lastDraw = null;
  // After the last stock card is discarded, the next seat draws — recycle fills the stock from
  // the discard pile (keeping the top face-up). WIN WIN only when recycle is impossible.
  state.turnUserId = nextPlayer(state, userId);
  state.phase = 'turn_draw';
  state.deadlineMs = null;
  state.revision += 1;
  return state;
}

// A normal throw still cannot return a စားဖဲ. If that exact card is the winning discard, the
// throw is the win: the eaten card leaves and the other thirteen cards are the shown hand.
export function playRummyDiscard(previous, { userId, cardId, revision, now = Date.now() }) {
  try {
    return discardRummyCard(previous, { userId, cardId, revision, now });
  } catch (error) {
    if (error.message !== 'cannot_return_eaten_card') throw error;
    let suggestion;
    try {
      suggestion = suggestRummyDeclaration(previous.hands[userId].map(card => card.id), previous.rules, { onlyDiscardId: cardId });
    } catch (searchError) {
      if (searchError instanceof RangeError) throw error;
      throw searchError;
    }
    if (suggestion.status === 'search_limit') throw new Error('rummy_auto_win_search_limit');
    if (suggestion.status !== 'found' || suggestion.discardId !== cardId) throw error;
    return declareRummy(previous, { userId, discardId: cardId, groups: suggestion.groups, revision, now });
  }
}

export function discardRummyPair(previous, { userId, cardIds, revision, now = Date.now() }) {
  requireTurn(previous, userId, 'turn_discard', revision, now);
  if (previous.rules.specialDiscardVersion !== 1 || !Array.isArray(cardIds) || cardIds.length !== 2 || cardIds[0] === cardIds[1]) throw new Error('invalid_discard_pair');
  const hand = previous.hands[userId];
  const cards = cardIds.map(id => hand.find(card => card.id === id));
  if (!cards.every(Boolean) || !sameRummyFace(cards[0], cards[1])) throw new Error('invalid_discard_pair');
  if (!canDiscardRummyPair(previous, userId, cards[0], cards[1])) throw new Error('cannot_return_eaten_card');
  const state = structuredClone(previous);
  if (!Array.isArray(state.discardOwners) || state.discardOwners.length !== state.discard.length) {
    state.discardOwners = state.discard.map((_, i) => i === state.discard.length - 1 ? state.lastDiscardBy ?? null : null);
  }
  for (const id of cardIds) {
    const index = state.hands[userId].findIndex(card => card.id === id);
    const card = state.hands[userId].splice(index, 1)[0];
    state.discard.push(card); state.discardOwners.push(userId);
    clearFeedRankOnDiscard(state, userId, card);
    state.discardEvents = [...(state.discardEvents ?? []), { revision: state.revision + 1, userId, card: structuredClone(card) }].slice(-100);
  }
  forgetRummyDiscards(state, userId, cardIds);
  state.skipDiscard ??= {};
  state.skipDiscard[userId] = true;
  state.pairDiscards ??= [];
  state.pairDiscards.push({ owner: userId, recipient: nextPlayer(state, userId), ids: [...cardIds], ready: false });
  // Keep lastDiscardBy null so ordinary "take top discard" stays closed; pair take uses pairChoices.
  state.lastDiscardBy = null; state.lastDraw = null;
  // Pair after the last stock card: next seat may still recycle and draw; do not end WIN WIN here.
  state.turnUserId = nextPlayer(state, userId); state.phase = 'turn_draw';
  state.deadlineMs = null;
  state.revision++;
  return state;
}

// Public table: when the stock is empty, shuffle every discard except the face-up top back into
// the stock. Returns false when there is nothing to recycle (WIN WIN).
export function recycleRummyStock(state) {
  if (!Array.isArray(state.stock) || state.stock.length > 0) return false;
  if (!Array.isArray(state.discard) || state.discard.length <= 1) return false;
  if (!Array.isArray(state.discardOwners) || state.discardOwners.length !== state.discard.length) {
    state.discardOwners = state.discard.map((_, i) => i === state.discard.length - 1 ? state.lastDiscardBy ?? null : null);
  }
  const top = state.discard.pop();
  const topOwner = state.discardOwners.pop();
  const recycled = state.discard.splice(0, state.discard.length);
  state.discardOwners.length = 0;
  state.stock = shuffleRummyDeck(recycled);
  state.discard.push(top);
  state.discardOwners.push(topOwner ?? null);
  state.stockRecycles = (state.stockRecycles ?? 0) + 1;
  return true;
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
  // A valid win may discard even a စားဖဲ-restricted card; wrong shows still obey discard rules.
  if (previous.rules.specialDiscardVersion === 1 && declaration.status !== 'valid') {
    const restriction = rummyDiscardRestriction(previous, userId, previous.hands[userId].find(card => card.id === discardId));
    if (restriction) throw new Error(restriction);
  }
  const state = structuredClone(previous);
  const index = state.hands[userId].findIndex((card) => card.id === discardId);
  const discarded = state.hands[userId].splice(index, 1)[0];
  state.revision += 1;
  if (declaration.status === 'valid') {
    state.muck.push(discarded);
    state.phase = 'scoring_pending';
    state.winnerId = userId;
    state.winningGroups = structuredClone(groups);
    state.deadlineMs = null;
    return state;
  }
  state.active = state.active.filter((id) => id !== userId);
  state.eliminated.push(userId);
  state.wrongShowHistory = [...(state.wrongShowHistory ?? []), { userId, groups: structuredClone(groups) }];
  state.wrongShowBy = userId;
  state.wrongShowGroups = structuredClone(groups);
  // Public table: fold the offender and keep playing when enough seats remain.
  const canContinue = state.rules.wrongShowContinues === true && state.active.length >= 2;
  if (canContinue) {
    state.foldedCards = [...(state.foldedCards ?? []), discarded];
    state.phase = 'turn_draw';
    state.reason = null;
    state.turnUserId = nextPlayer(state, userId);
    state.lastDiscardBy = null;
    state.lastDraw = null;
    state.deadlineMs = null;
    return state;
  }
  state.muck.push(discarded);
  state.phase = 'scoring_pending';
  state.reason = 'wrong_show';
  state.turnUserId = null;
  state.deadlineMs = null;
  return state;
}

// Redacted snapshot: no other hand, stock order, face-down discards or undealt card identities.
export function viewRummyRound(state, userId, now = Date.now()) {
  if (!state.players.includes(userId)) throw new Error('not_a_participant');
  const seatDiscards = seatOpenDiscards(state);
  const playerDiscards = {};
  for (const [owner, cards] of Object.entries(seatDiscards)) {
    playerDiscards[owner] = structuredClone(cards.at(-1));
  }
  if (!Object.keys(playerDiscards).length) {
    if (Array.isArray(state.discardOwners) && state.discardOwners.length === state.discard.length) {
      state.discard.forEach((card, index) => {
        const owner = state.discardOwners[index];
        if (owner != null) playerDiscards[owner] = structuredClone(card);
      });
    } else if (state.lastDiscardBy != null && state.discard.length) {
      playerDiscards[state.lastDiscardBy] = structuredClone(state.discard.at(-1));
    }
  }
  const pairOwner = (state.pairDiscards ?? []).at(-1)?.owner ?? null;
  const hasOpenPair = (state.pairDiscards ?? []).some(pair =>
    pair.ids.some(id => state.discard.some(card => card.id === id)));
  return {
    phase: state.phase, revision: state.revision, players: [...state.players], active: [...state.active],
    turnUserId: state.turnUserId, deadlineMs: null, serverNowMs: now,
    myHand: structuredClone(state.hands[userId]), stockCount: state.stock.length,
    discardTop: structuredClone(state.discard.at(-1) ?? null), discardCount: state.discard.length,
    lastDiscardBy: state.lastDiscardBy ?? null,
    lastPairDiscardBy: hasOpenPair ? pairOwner : null,
    playerDiscards,
    seatDiscards,
    eatenCards: seatEatenCards(state),
    ...(state.rules.specialDiscardVersion === 1 ? { pairChoices: rummyPairChoices(state, userId),
      skippedDiscardPending: !!state.skipDiscard?.[userId],
      restrictedDiscardIds: (state.hands[userId] ?? []).filter(card => rummyDiscardRestriction(state, userId, card)).map(card => card.id),
    } : {}),
    discardEvents: structuredClone(state.discardEvents ?? []),
    hasPlayerDiscard: state.lastDiscardBy === undefined
      ? state.revision > 0 && state.discard.length > 0
      : state.lastDiscardBy !== null || hasOpenPair,
    canTakeDiscard: canTakeRummyDiscard(state, userId),
    fourCardRaiseWinOnly: (() => {
      const top = state.discard.at(-1);
      if (!top || state.phase !== 'turn_draw' || state.turnUserId !== userId) return false;
      if (state.revision === 0 && state.players[0] === userId) return false;
      const owner = state.lastDiscardBy === undefined ? state.discardOwners?.at(-1) : state.lastDiscardBy;
      if (!(owner != null && nextPlayer(state, owner) === userId)) return false;
      return isFourCardRaiseTake(state, userId, top) && !pairCanWin(state, userId, top);
    })(),
    handCounts: Object.fromEntries(state.players.map((id) => [id, state.hands[id].length])),
    eliminated: [...state.eliminated], winnerId: state.winnerId,
    indicators: state.upperIndicator && state.lowerIndicator
      ? { upper: structuredClone(state.upperIndicator), lower: structuredClone(state.lowerIndicator) } : null,
  };
}
