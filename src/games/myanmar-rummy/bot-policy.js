import { suggestRummyDeclaration } from './melds.js';

// Public tables target four players, but never exceed their configured capacity.
export function rummyBotCount({ humans, seats, isPublic }) {
  if (!Number.isInteger(humans) || humans < 0 || !Number.isInteger(seats) || seats < 3 || seats > 5 || humans > seats) {
    throw new RangeError('Invalid room occupancy');
  }
  if (!isPublic || humans === 0) return 0;
  return Math.max(0, Math.min(4, seats) - humans);
}

// Choose only legal actions from the bot's own hand; never inspect the stock or another hand.
export function chooseRummyBotAction(state, userId) {
  if (state.turnUserId !== userId || !state.active.includes(userId)) throw new Error('invalid_turn');
  if (state.phase === 'turn_draw') return { type: 'draw', source: 'stock' };
  if (state.phase !== 'turn_discard') throw new Error('invalid_turn');
  const hand = state.hands[userId];
  const suggestion = suggestRummyDeclaration(hand.map((card) => card.id), state.rules);
  const forbidden = !state.rules.allowDiscardDrawn && state.lastDraw?.source === 'discard' ? state.lastDraw.id : null;
  if (suggestion.status === 'found' && suggestion.discardId !== forbidden) {
    return { type: 'declare', discardId: suggestion.discardId, groups: suggestion.groups };
  }
  const card = hand.findLast((item) => item.id !== forbidden);
  if (!card) throw new Error('no_legal_discard');
  return { type: 'discard', cardId: card.id };
}
