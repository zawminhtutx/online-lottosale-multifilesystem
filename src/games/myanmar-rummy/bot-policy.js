import { arrangeRummyHand, suggestRummyDeclaration } from './melds.js';
import { RUMMY_RANKS } from './cards.js';
import { canTakeRummyDiscard, rummyPairChoices } from './engine.js';
import { canDiscardRummyPair, rememberRummyEat, rummyDiscardRestriction } from './discard-rules.js';

// A pair or a near run is worth keeping, even before it forms a complete meld.
function affinity(card, hand) {
  if (card.joker) return 1000;
  const rank = RUMMY_RANKS.indexOf(card.rank);
  return hand.reduce((score, other) => {
    if (other.id === card.id || other.joker) return score;
    if (other.rank === card.rank && other.suit !== card.suit) return score + 3;
    if (other.suit !== card.suit || other.rank === card.rank) return score;
    const otherRank = RUMMY_RANKS.indexOf(other.rank);
    const distance = Math.min(Math.abs(rank - otherRank), card.rank === 'A' ? otherRank + 1 : other.rank === 'A' ? rank + 1 : 99);
    return score + (distance === 1 ? 3 : distance === 2 ? 1 : 0);
  }, 0);
}

// Avoid accepting a discard if it leaves the bot with no legal card to discard afterwards.
function canDiscardAfterEating(state, userId, card) {
  if (state.rules.specialDiscardVersion !== 1 || state.skipDiscard?.[userId]) return true;
  const next = structuredClone(state);
  next.hands[userId].push(card);
  rememberRummyEat(next, userId, card);
  return next.hands[userId].some(item => !rummyDiscardRestriction(next, userId, item));
}

// Public tables target four players, but never exceed their configured capacity.
export function rummyBotCount({ humans, seats, isPublic }) {
  if (!Number.isInteger(humans) || humans < 0 || !Number.isInteger(seats) || seats < 3 || seats > 6 || humans > seats) {
    throw new RangeError('Invalid room occupancy');
  }
  if (!isPublic || humans === 0) return 0;
  return Math.max(0, Math.min(4, seats) - humans);
}

// Choose only legal actions from the bot's own hand; never inspect the stock or another hand.
export function chooseRummyBotAction(state, userId) {
  if (state.turnUserId !== userId || !state.active.includes(userId)) throw new Error('invalid_turn');
  if (state.phase === 'turn_draw') {
    const hand = state.hands[userId];
    if (state.rules.specialDiscardVersion === 1) {
      const choices = rummyPairChoices(state, userId).filter(item => item.available);
      for (const choice of choices) {
        const added = [...hand, choice.card];
        if ((choice.winningOnly || canDiscardAfterEating(state, userId, choice.card)) &&
            (choice.winningOnly || choice.card.joker || affinity(choice.card, added) >= 3)) {
          return { type: 'draw', source: 'discard', discardId: choice.card.id };
        }
      }
    }
    const card = state.discard.at(-1);
    const available = card && canTakeRummyDiscard(state, userId);
    if (available && !hand.some(item => item.id === card.id || (!item.joker && !card.joker && item.rank === card.rank && item.suit === card.suit))) {
      const added = [...hand, card];
      const arranged = arrangeRummyHand(added.map(item => item.id), state.rules);
      const grouped = arranged.groups.some(group => group.ids.includes(card.id));
      const canDiscardOther = hand.some(item => !item.joker);
      if (canDiscardOther && canDiscardAfterEating(state, userId, card) && (card.joker || grouped || affinity(card, added) >= 3)) return { type: 'draw', source: 'discard' };
    }
    return { type: 'draw', source: 'stock' };
  }
  if (state.phase !== 'turn_discard') throw new Error('invalid_turn');
  const hand = state.hands[userId];
  const suggestion = suggestRummyDeclaration(hand.map((card) => card.id), state.rules);
  const forbidden = !state.rules.allowDiscardDrawn && state.lastDraw?.source === 'discard' ? state.lastDraw.id : null;
  const suggestionCard = hand.find(item => item.id === suggestion.discardId);
  const restriction = suggestionCard ? rummyDiscardRestriction(state, userId, suggestionCard) : 'missing';
  const canDeclare = state.rules.specialDiscardVersion === 1
    ? suggestion.status === 'found' && (restriction == null || restriction === 'cannot_return_eaten_card')
    : suggestion.discardId !== forbidden;
  if (suggestion.status === 'found' && canDeclare) {
    return { type: 'declare', discardId: suggestion.discardId, groups: suggestion.groups };
  }
  const legal = hand.filter(item => state.rules.specialDiscardVersion === 1
    ? !rummyDiscardRestriction(state, userId, item) : item.id !== forbidden);
  const natural = legal.filter(item => !item.joker);
  const candidates = natural.length ? natural : legal;
  const arrangement = arrangeRummyHand(hand.map(item => item.id), state.rules);
  const unmatched = new Set(arrangement.unmatched);
  const loose = candidates.filter(item => unmatched.has(item.id));
  const choices = loose.length ? loose : candidates;
  const isLone = card => state.rules.loneCards?.faces?.some(face => face.rank === card.rank && face.suit === card.suit) ?? false;
  const card = [...choices].sort((a, b) => (affinity(a, hand) + (isLone(a) ? 2 : 0)) - (affinity(b, hand) + (isLone(b) ? 2 : 0)) || a.id.localeCompare(b.id))[0];
  if (!card && state.rules.specialDiscardVersion === 1) {
    for (const first of hand) {
      const second = hand.find(item => item.id !== first.id && !item.joker && !first.joker && item.rank === first.rank && item.suit === first.suit);
      if (second && canDiscardRummyPair(state, userId, first, second)) {
        return { type: 'discard_pair', cardIds: [first.id, second.id] };
      }
    }
  }
  if (!card) throw new Error('no_legal_discard');
  return { type: 'discard', cardId: card.id };
}
