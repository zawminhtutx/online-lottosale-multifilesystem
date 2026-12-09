import { all, one, withTransaction } from '../../db.js';
import { badRequest, notFound } from '../../errors.js';
import { readRummyRound } from './store.js';
import { startRummyRoundWithHolds } from './start-round.js';
import { settleRummyWrongShow } from './settle-round.js';

// Orchestrator for the future server worker: settlement commits before the next deal is attempted.
// If restart fails, callers must surface the failure and retry; settlement remains committed.
export async function finishWrongShowAndRestart({ previousRoundId, adminPolicy, now = Date.now() }) {
  const result = await withTransaction((tx) => settleRummyWrongShow(tx, previousRoundId));
  const next = await withTransaction((tx) => restartRummyAfterWrongShow(tx, { previousRoundId, adminPolicy, now }));
  return { settlement: result.settlement, next };
}

// Internal prototype. Invoke in a new write transaction *after* wrong-show settlement commits.
// A failed new hold must never roll back the compensation already paid for the previous round.
// The caller supplies server-owned policy and must retry pending restarts after recoverable failures.
export async function restartRummyAfterWrongShow(tx, { previousRoundId, adminPolicy, now = Date.now() }) {
  const previous = await readRummyRound(tx, previousRoundId);
  if (!previous) throw notFound('Round not found');
  if (previous.state.phase !== 'settled' || previous.state.settlement?.kind !== 'wrong_show') {
    throw badRequest('မှားပိတ်ပွဲကို အရင်ငွေရှင်းရန် လိုအပ်ပါသည်');
  }
  const prior = await one(tx, 'SELECT next_round_id FROM myanmar_rummy_restarts WHERE previous_round_id = ?', [previousRoundId]);
  if (prior) return { replay: true, roundId: Number(prior.next_round_id) };
  const room = await one(tx, "SELECT owner_id, kind FROM myanmar_rummy_rooms WHERE id = ? AND status = 'open'", [previous.roomId]);
  if (!room) throw badRequest('စားပွဲပိတ်ထားပါသည်');
  const members = await all(tx, 'SELECT user_id FROM myanmar_rummy_members WHERE room_id = ?', [previous.roomId]);
  const current = new Set(members.map((member) => Number(member.user_id)));
  if (current.size !== previous.state.players.length || previous.state.players.some((id) => !current.has(id))) {
    throw badRequest('ကစားသမားစာရင်း ပြောင်းလဲသွားပါသည်');
  }
  const starter = room.kind === 'private' ? Number(room.owner_id) : previous.state.players[0];
  const next = await startRummyRoundWithHolds(tx, { roomId: previous.roomId, userId: starter, adminPolicy, now });
  await tx.execute({ sql: 'INSERT INTO myanmar_rummy_restarts(previous_round_id,next_round_id) VALUES (?,?)',
    args: [previousRoundId, next.roundId] });
  return { replay: false, roundId: next.roundId, state: next.state };
}
