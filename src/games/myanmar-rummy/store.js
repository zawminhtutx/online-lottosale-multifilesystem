import { one } from '../../db.js';

// Caller owns the write transaction and must perform membership/role checks before invoking this.
// Do not return state_json outside server code; project it through viewRummyRound for the requester.
export async function insertRummyRound(tx, roomId, state) {
  if (state.revision !== 0 || state.phase !== 'turn_draw') throw new RangeError('Invalid initial round state');
  return one(tx, `INSERT INTO myanmar_rummy_rounds(room_id, phase, revision, deadline_ms, state_json)
    VALUES (?, ?, ?, ?, ?) RETURNING id, room_id, revision`,
  [roomId, state.phase, state.revision, state.deadlineMs, JSON.stringify(state)]);
}

export async function readRummyRound(tx, roundId) {
  const row = await one(tx, 'SELECT id, room_id, phase, revision, deadline_ms, state_json FROM myanmar_rummy_rounds WHERE id = ?', [roundId]);
  if (!row) return null;
  const state = JSON.parse(row.state_json);
  const deadline = row.deadline_ms == null ? null : Number(row.deadline_ms);
  const stateDeadline = state.deadlineMs == null ? null : Number(state.deadlineMs);
  if (state.revision !== Number(row.revision) || state.phase !== row.phase || stateDeadline !== deadline) {
    throw new Error('rummy_round_state_mismatch');
  }
  state.deadlineMs = stateDeadline;
  return { id: Number(row.id), roomId: Number(row.room_id), state };
}

// The transition itself must be computed and written inside the same write transaction. A stale
// retry or competing worker cannot overwrite the winning transition.
export async function writeRummyRound(tx, roundId, expectedRevision, nextState) {
  if (!Number.isSafeInteger(expectedRevision) || nextState.revision !== expectedRevision + 1) {
    throw new RangeError('Invalid next round revision');
  }
  const updated = await one(tx, `UPDATE myanmar_rummy_rounds SET phase = ?, revision = ?, deadline_ms = ?, state_json = ?
    WHERE id = ? AND revision = ? RETURNING id`,
  [nextState.phase, nextState.revision, nextState.deadlineMs, JSON.stringify(nextState), roundId, expectedRevision]);
  if (!updated) throw new Error('stale_revision');
}
