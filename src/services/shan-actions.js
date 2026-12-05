import { blackjackValue } from './shan-blackjack.js';
import { points } from './shan-cards.js';

// Natural 8/9 and the agreed 18/19 blackjack combinations stand automatically.
export function isDo(hand) {
  return Array.isArray(hand) && (hand.length === 2 || hand.length === 3) &&
    (blackjackValue(hand) !== null || [8, 9].includes(points(hand)));
}

// Only players who have a hand count; spectators and room members do not.
export function singlePlayerHasDo(state) {
  return state.players?.length === 1 && state.players[0].stood === true && isDo(state.players[0].cards);
}

export function canBankerDraw(hand) {
  return Array.isArray(hand) && hand.length === 2 && !isDo(hand);
}

// Player hands below four points must draw; finished hands always stand.
export function playerActions(hand) {
  if (hand.length !== 2 && hand.length !== 3) throw new RangeError('Invalid hand size');
  if (hand.length === 3 || isDo(hand)) return ['stand'];
  const aNine = hand.some((card) => card.rank === 'A') && hand.some((card) => card.rank === '9');
  if (aNine || points(hand) < 4) return ['draw'];
  return ['draw', 'stand'];
}

// The three-point banker catches an already completed three-card hand.
export function canCatchAtThree(bankerHand, playerHand) {
  return blackjackValue(bankerHand) === null && points(bankerHand) === 3 && playerHand.length === 3;
}
