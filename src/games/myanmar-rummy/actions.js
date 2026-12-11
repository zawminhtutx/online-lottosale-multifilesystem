import { forbidden, notFound } from '../../errors.js';
import { declareRummy, discardRummyCard, drawRummyCard, viewRummyRound } from './engine.js';
import { arrangeRummyHand, suggestRummyDeclaration } from './melds.js';
import { settleRummyNormalWin, settleRummyWrongShow, settleRummyNoWinner } from './settle-round.js';
import { readRummyRound, writeRummyRound } from './store.js';

// Internal server API. Caller owns a write transaction and authenticates userId. The projection
// returned to the caller contains only that participant's private cards, never state_json.
export async function applyRummyAction(tx, { roundId, userId, action, revision, now = Date.now() }) {
  const round = await readRummyRound(tx, roundId);
  if (!round) throw notFound('Round not found');
  if (!round.state.players.includes(userId)) throw forbidden('Not a round participant');
  let next;
  if (action?.type === 'draw') next = drawRummyCard(round.state, { userId, source: action.source, revision, now });
  else if (action?.type === 'discard') next = discardRummyCard(round.state, { userId, cardId: action.cardId, revision, now });
  else if (action?.type === 'declare') next = declareRummy(round.state, { userId, discardId: action.discardId, groups: action.groups, revision, now });
  else throw new RangeError('Invalid rummy action');
  // Only the authenticated drawing player receives the private card, even if an automatic win
  // moves it out of the hand before the response is built.
  const drawnCard = action?.type === 'draw' && next.phase === 'turn_discard'
    ? structuredClone(next.hands[userId].at(-1)) : null;
  await writeRummyRound(tx, roundId, round.state.revision, next);
  if (action?.type === 'draw' && next.phase === 'turn_discard') {
    const hand = next.hands[userId].map(card => card.id);
    const forbiddenDiscard = !next.rules.allowDiscardDrawn && next.lastDraw?.source === 'discard' ? next.lastDraw.id : null;
    let suggestion = suggestRummyDeclaration(hand, next.rules);
    if (suggestion.status === 'found' && suggestion.discardId === forbiddenDiscard) {
      suggestion = { status: 'not_found' };
      for (const discardId of hand.filter(id => id !== forbiddenDiscard)) {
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
