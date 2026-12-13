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

// A banker showing ဒို — 8 or 9 points, or one of the agreed 18 / 19 pairs — ends the hand where it
// stands. Nobody draws against it: a player who is not ဒို themselves has lost without having to
// draw, and the banker settles the hand as it is. Only a two-card banker hand counts; once the
// banker has taken a third card the hand is played out as usual.
export function bankerDoEndsHand(bankerHand) {
  return Array.isArray(bankerHand) && bankerHand.length === 2 && isDo(bankerHand);
}

export function canBankerDraw(hand) {
  return Array.isArray(hand) && hand.length === 2 && !isDo(hand);
}

// Public table: 0–3 (and A+9, which is 0) must draw for both seats.
export function mustDraw(hand) {
  return Array.isArray(hand) && hand.length === 2 && !isDo(hand) && points(hand) < 4;
}

// Player hands below four points must draw; finished hands always stand.
export function playerActions(hand) {
  if (hand.length !== 2 && hand.length !== 3) throw new RangeError('Invalid hand size');
  if (hand.length === 3 || isDo(hand)) return ['stand'];
  if (mustDraw(hand)) return ['draw'];
  return ['draw', 'stand'];
}

// Banker draws under the same 0–3 rule as the player. At 4–7 they may stand; ဒို stands alone.
export function bankerActions(hand) {
  if (!Array.isArray(hand) || (hand.length !== 2 && hand.length !== 3)) throw new RangeError('Invalid hand size');
  if (hand.length === 3 || isDo(hand)) return ['stand'];
  if (mustDraw(hand)) return ['draw'];
  return ['draw', 'stand'];
}

// How a hand stands the moment it is dealt (services/shan-deal.js). Against a banker showing ဒို
// every hand stands as dealt, because nobody draws against it; otherwise a hand stands only when it
// has no draw to take — ဒို of its own, or four through seven where drawing is a choice the player
// has yet to make.
export function standsAsDealt(bankerHand, playerHand) {
  return bankerDoEndsHand(bankerHand) || !playerActions(playerHand).includes('draw');
}

// The three-point banker catches an already completed three-card hand.
export function canCatchAtThree(bankerHand, playerHand) {
  return blackjackValue(bankerHand) === null && points(bankerHand) === 3 && playerHand.length === 3;
}
