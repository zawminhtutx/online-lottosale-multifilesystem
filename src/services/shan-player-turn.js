import { badRequest } from '../errors.js';

export const playerTurnMs = 30_000;

// The deadline is persisted with the hand, not derived from a client clock.
export function advancePlayerTurn(state, now = Date.now()) {
  const caught = new Set((state.pendingCatches ?? []).map((entry) => entry.userId));
  const next = state.players.find((player) => !player.stood && !caught.has(player.userId));
  state.actionTurnUserId = next?.userId ?? null;
  state.actionDeadlineMs = next ? now + playerTurnMs : null;
}

export function requirePlayerTurn(state, userId, now = Date.now(), automatic = false) {
  // Hands created before this feature keep the old action semantics.
  if (!Object.hasOwn(state, 'actionTurnUserId')) return;
  if (state.actionTurnUserId !== userId) throw badRequest('Wait for your turn');
  if (!automatic && (!Number.isSafeInteger(state.actionDeadlineMs) || now >= state.actionDeadlineMs)) throw badRequest('Player turn expired');
}
