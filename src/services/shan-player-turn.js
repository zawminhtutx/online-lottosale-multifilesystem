import { badRequest } from '../errors.js';

export const playerTurnMs = 30_000;

// The deadline is persisted with the hand, not derived from a client clock. The hand carries the
// window it was dealt with (state.turnMs, stamped by dealHand from the admin's setting), so the
// admin changing it never shortens a move already under way.
//
// Once no player is left to act it is the banker's move, and that gets the same window: a banker who
// lets it run out has the house play the hand out for them, so a table is never held up by one
// chair (shan-local-clock.js).
export function advancePlayerTurn(state, now = Date.now()) {
  const turnMs = Number.isSafeInteger(state.turnMs) ? state.turnMs : playerTurnMs;
  const caught = new Set((state.pendingCatches ?? []).map((entry) => entry.userId));
  const next = state.players.find((player) => !player.stood && !caught.has(player.userId));
  state.actionTurnUserId = next?.userId ?? null;
  state.actionDeadlineMs = next ? now + turnMs : null;
  if (next) delete state.bankerDeadlineMs;
  else state.bankerDeadlineMs = now + turnMs;
}

export function requirePlayerTurn(state, userId, now = Date.now(), automatic = false) {
  // Hands created before this feature keep the old action semantics.
  if (!Object.hasOwn(state, 'actionTurnUserId')) return;
  if (state.actionTurnUserId !== userId) throw badRequest('Wait for your turn');
  if (!automatic && (!Number.isSafeInteger(state.actionDeadlineMs) || now >= state.actionDeadlineMs)) throw badRequest('Player turn expired');
}
