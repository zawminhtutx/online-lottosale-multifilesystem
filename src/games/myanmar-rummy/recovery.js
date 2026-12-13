import { all, db, one, withTransaction } from '../../db.js';
import { broadcast } from '../../live.js';
import { restartRummyAfterWrongShow } from './restart-round.js';
import { readRummySettings } from './settings.js';
import { readRummyRound, writeRummyRound } from './store.js';
import { RUMMY_DISCONNECT_GRACE_MS } from './presence.js';
import { pruneOfflineRummyPublicMembers } from './rooms.js';
import { settleRummyAbandonment } from './settle-round.js';
import { advanceRummyBots } from './bot-runner.js';
import { settleMissedRummyWin } from './actions.js';

export async function recoverRummyDisconnects(now = Date.now()) {
  if (!await one(db, "SELECT name FROM sqlite_master WHERE type='table' AND name='myanmar_rummy_presence'")) return;
  if (!await one(db, "SELECT key FROM settings WHERE key='myanmar_rummy_money_ready' AND value='1'")) return;
  const candidates = await all(db, `SELECT DISTINCT p.round_id FROM myanmar_rummy_presence p
    JOIN myanmar_rummy_rounds g ON g.id=p.round_id WHERE g.phase IN ('turn_draw','turn_discard') AND p.last_seen_ms<=?
      AND p.user_id NOT IN (SELECT CAST(value AS INTEGER) FROM settings WHERE key GLOB 'rummy_bot_[0-9]*')`,
  [now - RUMMY_DISCONNECT_GRACE_MS]);
  for (const candidate of candidates) {
    try {
      const roomId = await withTransaction(async (tx) => {
        const round = await readRummyRound(tx, Number(candidate.round_id));
        if (!round || !['turn_draw', 'turn_discard'].includes(round.state.phase)) return null;
        const expired = await one(tx, `SELECT user_id FROM myanmar_rummy_presence WHERE round_id=? AND last_seen_ms<=?
          AND user_id NOT IN (SELECT CAST(value AS INTEGER) FROM settings WHERE key GLOB 'rummy_bot_[0-9]*')
          ORDER BY last_seen_ms,user_id LIMIT 1`, [round.id, now - RUMMY_DISCONNECT_GRACE_MS]);
        if (!expired || !round.state.players.includes(Number(expired.user_id))) return null;
        const next = structuredClone(round.state);
        next.phase = 'scoring_pending';
        next.reason = 'abandonment';
        next.abandonedBy = Number(expired.user_id);
        next.deadlineMs = null;
        next.revision += 1;
        await writeRummyRound(tx, round.id, round.state.revision, next);
        await settleRummyAbandonment(tx, round.id);
        return round.roomId;
      });
      if (roomId !== null) broadcast('myanmar_rummy', { room_id: roomId });
    } catch (error) { console.error('Rummy disconnect recovery failed:', error); }
  }
}

// Retry only the latest settled wrong-show in each room. Abandonment / disconnect settlement does
// not auto-restart: players must press start for the next round. Each wrong-show restart and its
// holds commit in one transaction, separately from the already committed settlement; workers are
// idempotent.
export async function recoverRummyRestarts(now = Date.now()) {
  if (!await one(db, "SELECT name FROM sqlite_master WHERE type='table' AND name='myanmar_rummy_restarts'")) return;
  const settings = await readRummySettings(db);
  if (!settings.enabled || !await one(db, "SELECT key FROM settings WHERE key='myanmar_rummy_money_ready' AND value='1'")) return;
  const candidates = await all(db, `SELECT g.id,g.room_id FROM myanmar_rummy_rounds g
    JOIN myanmar_rummy_rooms r ON r.id=g.room_id AND r.status='open'
    WHERE g.phase='settled' AND NOT EXISTS (SELECT 1 FROM myanmar_rummy_restarts x WHERE x.previous_round_id=g.id)
    AND NOT EXISTS (SELECT 1 FROM myanmar_rummy_rounds newer WHERE newer.room_id=g.room_id AND newer.id>g.id)
    AND json_extract(g.state_json, '$.settlement.kind')='wrong_show'`);
  for (const candidate of candidates) {
    try {
      const result = await withTransaction(async (tx) => {
        const latest = await one(tx, 'SELECT id FROM myanmar_rummy_rounds WHERE room_id=? ORDER BY id DESC LIMIT 1', [candidate.room_id]);
        if (Number(latest?.id) !== Number(candidate.id)) return null;
        return restartRummyAfterWrongShow(tx, { previousRoundId: Number(candidate.id), adminPolicy: settings.policy, now });
      });
      if (result && !result.replay) broadcast('myanmar_rummy', { room_id: Number(candidate.room_id) });
    } catch (error) {
      // Insufficient funds, a closed room or changed membership are expected waiting conditions.
      if (error.status !== 400 && error.status !== 403 && error.status !== 404) console.error('Rummy restart recovery failed:', error);
    }
  }
}

export function startRummyRecovery() {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await recoverRummyDisconnects();
      try { await withTransaction((tx) => pruneOfflineRummyPublicMembers(tx)); }
      catch (error) { console.error('Rummy public seat prune failed:', error); }
      await recoverRummyRestarts();
      await recoverRummyMissedWins();
      await recoverRummyBotTurns();
    }
    catch (error) { console.error('Rummy recovery failed:', error); }
    finally { running = false; }
  }, 1000);
  timer.unref();
  return () => clearInterval(timer);
}

export async function recoverRummyMissedWins() {
  if (!await one(db, "SELECT key FROM settings WHERE key='myanmar_rummy_money_ready' AND value='1'")) return;
  const rounds = await all(db, "SELECT id,room_id FROM myanmar_rummy_rounds WHERE phase='turn_draw'");
  for (const round of rounds) {
    try {
      const settled = await withTransaction(tx => settleMissedRummyWin(tx, Number(round.id)));
      if (settled) broadcast('myanmar_rummy', { room_id: Number(round.room_id) });
    } catch (error) { console.error('Rummy missed win recovery failed:', error); }
  }
}

export async function recoverRummyBotTurns() {
  if (!await one(db, "SELECT key FROM settings WHERE key='myanmar_rummy_money_ready' AND value='1'")) return;
  const rounds = await all(db, "SELECT id,room_id FROM myanmar_rummy_rounds WHERE phase IN ('turn_draw','turn_discard')");
  for (const round of rounds) {
    try {
      const moved = await withTransaction(tx => advanceRummyBots(tx, Number(round.id)));
      if (moved) broadcast('myanmar_rummy', { room_id: Number(round.room_id) });
    } catch (error) { console.error('Rummy bot turn failed:', error); }
  }
}
