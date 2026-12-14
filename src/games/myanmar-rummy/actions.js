import { forbidden, notFound } from '../../errors.js';
import { declareRummy, discardRummyPair, drawRummyCard, playRummyDiscard, viewRummyRound } from './engine.js';
import { arrangeRummyHand, findCompleteRummyHand, suggestRummyDeclaration } from './melds.js';
import { rummyDiscardRestriction } from './discard-rules.js';
import { settleRummyNormalWin, settleRummyWrongShow, settleRummyNoWinner } from './settle-round.js';
import { readRummyRound, writeRummyRound } from './store.js';

// Recover a previously missed complete hand once every player has 13 cards. If several already
// qualify, their historical finishing order is unknown, so do not guess who should be paid.
export async function settleMissedRummyWin(tx, roundId) {
  const round = await readRummyRound(tx, roundId);
  const state = round?.state;
  if (!state || state.phase !== 'turn_draw' || state.players.some(id => state.hands[id]?.length !== 13)) return null;
  const winners = [];
  for (const player of state.players) {
    const result = findCompleteRummyHand(state.hands[player].map(card => card.id), state.rules);
    if (result.status === 'search_limit') return null;
    if (result.status === 'found') winners.push({ player, groups: result.groups });
  }
  if (winners.length !== 1) return null;
  const next = structuredClone(state);
  next.phase = 'scoring_pending'; next.revision++; next.winnerId = winners[0].player;
  next.winningGroups = winners[0].groups; next.autoInitialWin = true; next.turnUserId = null;
  await writeRummyRound(tx, roundId, state.revision, next);
  return settleRummyNormalWin(tx, roundId);
}

// Internal server API. Caller owns a write transaction and authenticates userId. The projection
// returned to the caller contains only that participant's private cards, never state_json.
export async function applyRummyAction(tx, { roundId, userId, action, revision, now = Date.now() }) {
  const round = await readRummyRound(tx, roundId);
  if (!round) throw notFound('Round not found');
  if (!round.state.players.includes(userId)) throw forbidden('Not a round participant');
  // A hand left complete by an older server must win before the player draws again.
  if (action?.type === 'draw' && round.state.phase === 'turn_draw' && round.state.turnUserId === userId &&
      round.state.active.includes(userId) && round.state.revision === revision) {
    const found = findCompleteRummyHand(round.state.hands[userId].map(card => card.id), round.state.rules);
    if (found.status === 'search_limit') throw new Error('rummy_auto_win_search_limit');
    if (found.status === 'found') {
      const complete = structuredClone(round.state);
      complete.phase = 'scoring_pending'; complete.revision++; complete.winnerId = userId;
      complete.winningGroups = found.groups; complete.autoInitialWin = true; complete.turnUserId = null;
      await writeRummyRound(tx, roundId, round.state.revision, complete);
      const settled = await settleRummyNormalWin(tx, roundId);
      const finalState = (await readRummyRound(tx, roundId)).state;
      return { view: viewRummyRound(finalState, userId, now), settlement: settled.settlement, restartRequired: false };
    }
  }
  let next;
  if (action?.type === 'draw') next = drawRummyCard(round.state, { userId, source: action.source, discardId: action.discardId, revision, now });
  else if (action?.type === 'discard') next = playRummyDiscard(round.state, { userId, cardId: action.cardId, revision, now });
  else if (action?.type === 'discard_pair') next = discardRummyPair(round.state, { userId, cardIds: action.cardIds, revision, now });
  else if (action?.type === 'declare') next = declareRummy(round.state, { userId, discardId: action.discardId, groups: action.groups, revision, now });
  else throw new RangeError('Invalid rummy action');
  // Only the authenticated drawing player receives the private card, even if an automatic win
  // moves it out of the hand before the response is built.
  const drawnCard = action?.type === 'draw' && next.hands[userId].length > round.state.hands[userId].length
    ? structuredClone(next.hands[userId].at(-1)) : null;
  if (action?.type === 'draw' && next.rules.specialDiscardVersion === 1 && next.phase === 'turn_draw' && drawnCard) {
    const found = findCompleteRummyHand(next.hands[userId].map(card => card.id), next.rules);
    if (found.status === 'search_limit') throw new Error('rummy_auto_win_search_limit');
    if (found.status === 'found') {
      next.phase = 'scoring_pending'; next.winnerId = userId; next.winningGroups = found.groups;
      next.autoInitialWin = true; next.turnUserId = null;
    }
  }
  await writeRummyRound(tx, roundId, round.state.revision, next);
  if (action?.type === 'draw' && next.phase === 'turn_discard') {
    const hand = next.hands[userId].map(card => card.id);
    const forbiddenDiscard = !next.rules.allowDiscardDrawn && next.lastDraw?.source === 'discard' ? next.lastDraw.id : null;
    let suggestion = suggestRummyDeclaration(hand, next.rules);
    const disallowed = id => {
      if (next.rules.specialDiscardVersion !== 1) return id === forbiddenDiscard;
      const card = next.hands[userId].find(item => item.id === id);
      const restriction = rummyDiscardRestriction(next, userId, card);
      // စားဖဲ may be the winning discard. Feeding the seat below still may not.
      return restriction != null && restriction !== 'cannot_return_eaten_card';
    };
    if (suggestion.status === 'found' && disallowed(suggestion.discardId)) {
      suggestion = { status: 'not_found' };
      for (const discardId of hand.filter(id => !disallowed(id))) {
        const candidate = suggestRummyDeclaration(hand, next.rules, { onlyDiscardId: discardId });
        if (candidate.status !== 'not_found') { suggestion = candidate; break; }
      }
    }
    if (suggestion.status === 'search_limit') throw new Error('rummy_auto_win_search_limit');
    if (suggestion.status === 'found') {
      const declared = declareRummy(next, { userId, discardId: suggestion.discardId, groups: suggestion.groups, revision: next.revision, now });
      await writeRummyRound(tx, roundId, next.revision, declared);
      next = declared;
    }
  }
  let settlement = null;
  if (next.phase === 'scoring_pending') {
    const result = next.reason === 'wrong_show' ? await settleRummyWrongShow(tx, roundId)
      : next.reason === 'stock_exhausted' ? await settleRummyNoWinner(tx, roundId) : await settleRummyNormalWin(tx, roundId);
    settlement = result.settlement;
    next = (await readRummyRound(tx, roundId)).state;
  }
  return { view: viewRummyRound(next, userId, now), settlement, ...(drawnCard ? { drawnCard } : {}),
    restartRequired: next.phase === 'settled' && next.settlement?.kind === 'wrong_show' };
}

// Suggestion uses only the server-stored hand and does not mutate the game or expose other hands.
export async function suggestRummyAction(tx, { roundId, userId }) {
  const round = await readRummyRound(tx, roundId);
  if (!round) throw notFound('Round not found');
  const state = round.state;
  if (!state.players.includes(userId)) throw forbidden('Not a round participant');
  if (state.phase !== 'turn_discard' || state.turnUserId !== userId) throw new Error('invalid_turn');
  return suggestRummyDeclaration(state.hands[userId].map((card) => card.id), state.rules);
}

export async function suggestRummyHandOrder(tx, { roundId, userId }) {
  const round = await readRummyRound(tx, roundId);
  if (!round) throw notFound('Round not found');
  if (!round.state.players.includes(userId)) throw forbidden('Not a round participant');
  if (!['turn_draw', 'turn_discard'].includes(round.state.phase)) throw new Error('invalid_turn');
  return { revision: round.state.revision, ...arrangeRummyHand(round.state.hands[userId].map(card => card.id), round.state.rules) };
}
