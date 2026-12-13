import { points } from './shan-cards.js';
import { randomInt } from 'node:crypto';
import { isDo } from './shan-actions.js';

// Inputs intentionally contain only the bot's hand and public opponent information.
// The caller validates settings and applies the rules through the game state machine.
export function botDecision(hand, opponents, settings = {}) {
  if (isDo(hand)) return { action: 'stand' };
  const score = points(hand);
  // ဖမ်း at three comes before the forced draw: a 3-point banker may catch a finished three-card hand.
  if (score === 3 && settings.catchEnabled) {
    const candidate = opponents.find((opponent) => opponent.cardCount === 3 && opponent.catchable);
    if (candidate) return { action: 'catch', targetId: candidate.id };
  }
  // Public table: banker on 0–3 (A+9 included) must draw, whatever the stand_at policy says.
  if (hand.length === 2 && score < 4) return { action: 'draw' };
  if (hand.length >= 3) return { action: 'stand' };
  if (Array.isArray(settings.drawPoints)) return { action: settings.drawPoints.includes(score) ? 'draw' : 'stand' };
  if (Number.isInteger(settings.playerWinTarget)) {
    // A local-test heuristic, not a fixed win rate. With a player standing at
    // five points, a random-deck simulation gave roughly 50%-64% before
    // catches. Real results vary with strategy, seats, and blackjack.
    const weakChance = Math.max(0, Math.min(1, (settings.playerWinTarget - 50) / 14));
    const useWeakPolicy = randomInt(10000) < Math.round(weakChance * 10000);
    const draw = useWeakPolicy ? score >= 5 : score < 5;
    return { action: draw ? 'draw' : 'stand' };
  }
  return { action: score < (settings.standAt ?? 5) ? 'draw' : 'stand' };
}
