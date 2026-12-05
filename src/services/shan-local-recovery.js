import { all, db, one, withTransaction } from '../db.js';
import { onlineUserIds } from '../live.js';
import { disconnectedBankerDeadline } from './shan-room.js';
import { advanceBotIfReady } from './shan-bot-turn.js';
import { dealHand } from './shan-deal.js';
import { finishDisconnectedBanker } from './shan-banker.js';
import { startNextLocalBot } from './shan-local-rotation.js';
import { playerDraw, playerStand } from './shan-deal.js';
import { playerActions } from './shan-actions.js';
import { playLocalPublicBot } from './shan-local-bot-player.js';
import { hasSharedShanRoomPresence, localShanRoomPresenceEnabled, sharedShanOnlineIds } from './shan-online-presence.js';
import { onlineShanEnabled } from './shan-online-public.js';
import { reconcileDisconnectedSeats } from './shan-disconnected-seats.js';

// Test-only recovery: caller supplies presence and time so boundaries can be tested.
export async function reconcileLocalDisconnects(onlineIds, now = Date.now(), { sharedPresence = false, publicOnly = false } = {}) {
  const active = await all(db, `SELECT id FROM shan_banker_turns
    WHERE status = 'active' AND banker_is_bot = 0 AND rules_accepted_at IS NOT NULL AND
      (? = 0 OR EXISTS (SELECT 1 FROM settings s WHERE s.key = 'shan_online_public_room' AND s.value = CAST(shan_banker_turns.room_id AS TEXT)))`, [publicOnly ? 1 : 0]);
  const online = new Set(onlineIds);
  for (const { id } of active) await withTransaction(async (tx) => {
    let turn = await one(tx, `SELECT * FROM shan_banker_turns WHERE id = ? AND status = 'active'`, [id]);
    if (!turn) return;
    const bankerPresent = sharedPresence ? await hasSharedShanRoomPresence(tx, turn.banker_user_id, turn.room_id, now) : online.has(turn.banker_user_id);
    if (!turn.banker_taken_over && bankerPresent) {
      if (turn.disconnected_at_ms !== null) await tx.execute({ sql: 'UPDATE shan_banker_turns SET disconnected_at_ms = NULL WHERE id = ?', args: [id] });
      return;
    }
    if (!turn.banker_taken_over && turn.disconnected_at_ms === null) {
      await tx.execute({ sql: 'UPDATE shan_banker_turns SET disconnected_at_ms = ? WHERE id = ?', args: [now, id] });
      return;
    }
    if (!turn.banker_taken_over) {
      if (!disconnectedBankerDeadline(turn.disconnected_at_ms, now).replaceBanker) return;
      await tx.execute({ sql: 'UPDATE shan_banker_turns SET banker_taken_over = 1 WHERE id = ?', args: [id] });
      turn = { ...turn, banker_taken_over: 1 };
    }
    const hand = await one(tx, `SELECT id, status FROM shan_hands WHERE turn_id = ? ORDER BY hand_number DESC LIMIT 1`, [id]);
    if (hand?.status === 'betting') {
      const bet = await one(tx, `SELECT id FROM shan_bets WHERE hand_id = ? AND status = 'held' LIMIT 1`, [hand.id]);
      if (bet) await dealHand(tx, hand.id);
      else await tx.execute({ sql: `UPDATE shan_hands SET status = 'settled', settled_at = datetime('now') WHERE id = ?`, args: [hand.id] });
    }
    if (hand) {
      await playLocalPublicBot(tx, hand.id, sharedPresence ? null : 'shan_local_public_room');
      await advanceBotIfReady(tx, hand.id);
    }
    const stillActive = await one(tx, `SELECT id FROM shan_banker_turns WHERE id = ? AND status = 'active'`, [id]);
    if (stillActive) {
      const unfinished = await one(tx, `SELECT id FROM shan_hands WHERE turn_id = ? AND status <> 'settled' LIMIT 1`, [id]);
      if (!unfinished) await finishDisconnectedBanker(tx, id);
    }
    await startNextLocalBot(tx, turn.room_id);
  });
  await reconcileLocalPlayerDisconnects(onlineIds, now, { sharedPresence, publicOnly });
}

// A player gets fifteen seconds to return. Only after that grace period do we
// take the least intrusive legal action: stand when allowed, otherwise draw.
export async function reconcileLocalPlayerDisconnects(onlineIds, now = Date.now(), { sharedPresence = false, publicOnly = false } = {}) {
  const online = new Set(onlineIds);
  const candidates = await all(db, `SELECT h.id AS hand_id, b.user_id FROM shan_hands h
    JOIN shan_banker_turns t ON t.id = h.turn_id JOIN shan_bets b ON b.hand_id = h.id
    WHERE h.status = 'playing' AND t.status = 'active' AND b.status = 'held'
      AND NOT EXISTS (SELECT 1 FROM settings s WHERE s.key IN ('shan_local_bot_player_id', 'shan_local_funded_bot_player_id')
        AND CAST(s.value AS INTEGER) = b.user_id)
      AND (? = 0 OR EXISTS (SELECT 1 FROM settings s WHERE s.key = 'shan_online_public_room' AND s.value = CAST(t.room_id AS TEXT)))`, [publicOnly ? 1 : 0]);
  for (const candidate of candidates) await withTransaction(async (tx) => {
    const key = `shan_player_disconnect:${candidate.hand_id}:${candidate.user_id}`;
    const hand = await one(tx, `SELECT h.private_state, t.room_id FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id
      JOIN shan_bets b ON b.hand_id = h.id AND b.user_id = ? AND b.status = 'held'
      WHERE h.id = ? AND h.status = 'playing' AND t.status = 'active'`, [candidate.user_id, candidate.hand_id]);
    if (!hand) { await tx.execute({ sql: 'DELETE FROM settings WHERE key = ?', args: [key] }); return; }
    const state = JSON.parse(hand.private_state);
    const player = state.players.find((entry) => entry.userId === candidate.user_id);
    if (Object.hasOwn(state, 'actionTurnUserId') && state.actionTurnUserId !== candidate.user_id) return;
    const playerPresent = sharedPresence ? await hasSharedShanRoomPresence(tx, candidate.user_id, hand.room_id, now) : online.has(candidate.user_id);
    if (!player || player.stood || state.pendingCatches?.some((entry) => entry.userId === candidate.user_id) || playerPresent) {
      await tx.execute({ sql: 'DELETE FROM settings WHERE key = ?', args: [key] });
      return;
    }
    const disconnected = await one(tx, 'SELECT value FROM settings WHERE key = ?', [key]);
    if (!disconnected) {
      await tx.execute({ sql: 'INSERT INTO settings(key, value) VALUES (?, ?)', args: [key, String(now)] });
      return;
    }
    const since = Number(disconnected.value);
    if (!Number.isSafeInteger(since) || now < since || now - since < 15000) return;
    const actions = playerActions(player.cards);
    if (actions.includes('stand')) await playerStand(tx, { handId: candidate.hand_id, userId: candidate.user_id, automatic: true });
    else if (actions.includes('draw')) await playerDraw(tx, { handId: candidate.hand_id, userId: candidate.user_id, automatic: true });
    await tx.execute({ sql: 'DELETE FROM settings WHERE key = ?', args: [key] });
    await advanceBotIfReady(tx, candidate.hand_id, now);
    await startNextLocalBot(tx, hand.room_id);
  });
  // Remove timers for bets that settled or hands that ended between polls.
  await db.execute(`DELETE FROM settings WHERE key GLOB 'shan_player_disconnect:*' AND key NOT IN (
    SELECT 'shan_player_disconnect:' || h.id || ':' || b.user_id FROM shan_hands h
      JOIN shan_banker_turns t ON t.id = h.turn_id JOIN shan_bets b ON b.hand_id = h.id
      WHERE h.status = 'playing' AND t.status = 'active' AND b.status = 'held')`);
}

// After a server outage the banker may have been unable to reconnect. Give a
// fresh grace period rather than treating server downtime as player absence.
export async function resetLocalRecoveryGrace({ publicOnly = false } = {}) {
  await db.execute({ sql: `UPDATE shan_banker_turns SET disconnected_at_ms = NULL
    WHERE status = 'active' AND banker_is_bot = 0 AND banker_taken_over = 0 AND
      (? = 0 OR EXISTS (SELECT 1 FROM settings s WHERE s.key = 'shan_online_public_room' AND s.value = CAST(shan_banker_turns.room_id AS TEXT)))`, args: [publicOnly ? 1 : 0] });
  await db.execute("DELETE FROM settings WHERE key GLOB 'shan_player_disconnect:*'");
  await db.execute("DELETE FROM settings WHERE key GLOB 'shan_absent_seat:*'");
}

export function startLocalRecovery() {
  let running = false;
  let initialized = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      if (!initialized) { await resetLocalRecoveryGrace(); initialized = true; }
      const sharedPresence = await localShanRoomPresenceEnabled(db);
      await reconcileLocalDisconnects(sharedPresence ? [] : onlineUserIds(), Date.now(), { sharedPresence });
      if (sharedPresence) await reconcileDisconnectedSeats();
    }
    catch (error) { console.error('Local Shan recovery failed:', error); }
    finally { running = false; }
  }, 10000);
  timer.unref();
  return () => clearInterval(timer);
}

// Opt-in online worker: presence is shared in the database, and each decision
// checks it again in the same transaction before acting on a missing user.
export function startOnlineRecovery() {
  let running = false;
  let initialized = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      if (!await onlineShanEnabled(db)) return;
      if (!initialized) { await resetLocalRecoveryGrace(); initialized = true; }
      const now = Date.now();
      await reconcileLocalDisconnects(await sharedShanOnlineIds(db, now), now, { sharedPresence: true });
      await reconcileDisconnectedSeats(now);
      await db.execute({ sql: 'DELETE FROM shan_presence_sessions WHERE expires_at_ms < ?', args: [now - 86400000] });
    } catch (error) { console.error('Online Shan recovery failed:', error); }
    finally { running = false; }
  }, 10000);
  timer.unref();
  return () => clearInterval(timer);
}
