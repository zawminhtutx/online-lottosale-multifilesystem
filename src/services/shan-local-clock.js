import { all, db, one, withTransaction } from '../db.js';
import { dealHand } from './shan-deal.js';
import { openNextHand } from './shan-hands.js';
import { advanceBotIfReady } from './shan-bot-turn.js';
import { startNextLocalBot } from './shan-local-rotation.js';
import { finishTestBotBanker } from './shan-banker.js';
import { canCoverMinimumBet } from './shan-settlement.js';
import { onlineShanEnabled, startOnlinePublicBotIfNeeded } from './shan-online-public.js';
import { addLocalPublicBotBet } from './shan-local-bot-player.js';
import { nextBanker } from './shan-rotation.js';
import { playerDraw, playerStand, retirePlayerSeat } from './shan-deal.js';
import { playerActions } from './shan-actions.js';
import { playLocalPublicBot } from './shan-local-bot-player.js';
import { turnMinimumBetPercent } from './shan-bet-policy.js';
import { closeExpiredShanRooms } from './shan-room-time.js';
import { minimumBet } from './shan-settlement.js';

export const localClockStartedAt = Date.now();
const bettingMs = 30000;
const replayMs = 25000;
function sqliteTime(value) {
  const parsed = Date.parse(`${String(value).replace(' ', 'T')}Z`);
  if (!Number.isFinite(parsed)) throw new Error('Invalid Shan hand timestamp');
  return parsed;
}

// Null means this is not a public bot betting hand with a held bet.
export async function localBotBettingDeadline(tx, handId, startedAt = localClockStartedAt, roomSettingKey = 'shan_local_public_room') {
  const row = await one(tx, `SELECT MIN(b.created_at) AS first_bet,
    (SELECT COUNT(*) FROM shan_room_members m WHERE m.room_id = t.room_id) AS member_count FROM shan_hands h
    JOIN shan_banker_turns t ON t.id = h.turn_id
    JOIN shan_bets b ON b.hand_id = h.id AND b.status = 'held'
    WHERE h.id = ? AND h.status = 'betting' AND t.status = 'active' AND t.banker_is_bot = 1
      AND (? IS NULL OR EXISTS (SELECT 1 FROM settings s WHERE s.key = ? AND s.value = CAST(t.room_id AS TEXT)))`, [handId, roomSettingKey, roomSettingKey]);
  const delay = roomSettingKey === null && Number(row?.member_count) === 1 ? 3000 : bettingMs;
  return row?.first_bet ? Math.max(sqliteTime(row.first_bet), startedAt) + delay : null;
}

// One caller-owned transaction per hand makes polling and retries safe.
export async function reconcileLocalBotClock(now = Date.now(), startedAt = localClockStartedAt, roomSettingKey = 'shan_local_public_room') {
  // A rented room whose hours have run out closes here, at a moment with no hand in play.
  await closeExpiredShanRooms(db, new Date(now), { withTransaction });
  const playing = await all(db, `SELECT h.id, h.private_state FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id
    WHERE h.status = 'playing' AND t.status = 'active'`);
  const botRows = await all(db, "SELECT value FROM settings WHERE key IN ('shan_local_bot_player_id', 'shan_local_funded_bot_player_id')");
  const botIds = new Set(botRows.map((row) => Number(row.value)));
  for (const candidate of playing) {
    const snapshot = JSON.parse(candidate.private_state);
    if (Number.isSafeInteger(snapshot.botCatchNotBeforeMs) && now >= snapshot.botCatchNotBeforeMs) {
      await withTransaction(async (tx) => {
        const hand = await one(tx, `SELECT t.room_id FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id WHERE h.id = ? AND h.status = 'playing' AND t.status = 'active'`, [candidate.id]);
        if (!hand) return;
        await advanceBotIfReady(tx, candidate.id, now);
        if (roomSettingKey === null) await startOnlinePublicBotIfNeeded(tx, hand.room_id);
        else await startNextLocalBot(tx, hand.room_id);
      });
    }
    if (!Number.isSafeInteger(snapshot.actionTurnUserId) || !Number.isSafeInteger(snapshot.actionDeadlineMs) ||
        (now < snapshot.actionDeadlineMs && !botIds.has(snapshot.actionTurnUserId))) continue;
    await withTransaction(async (tx) => {
    const hand = await one(tx, `SELECT h.private_state, t.room_id FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id WHERE h.id = ? AND h.status = 'playing' AND t.status = 'active'`, [candidate.id]);
    if (!hand) return;
    const state = JSON.parse(hand.private_state);
    if (!Number.isSafeInteger(state.actionTurnUserId) || !Number.isSafeInteger(state.actionDeadlineMs)) return;
    await playLocalPublicBot(tx, candidate.id, null);
    const updated = await one(tx, `SELECT private_state FROM shan_hands WHERE id = ? AND status = 'playing'`, [candidate.id]);
    if (!updated) return;
    const current = JSON.parse(updated.private_state);
    if (!Number.isSafeInteger(current.actionTurnUserId) || now < current.actionDeadlineMs) return;
    const player = current.players.find((p) => p.userId === current.actionTurnUserId);
    if (!player) throw new Error('Invalid Shan player turn');
    // The seat's bet may have gone while it was that seat's turn — refunded, or settled by a catch.
    // Such a seat cannot act: close it and let the hand carry on, rather than failing every pass.
    const held = await one(tx, `SELECT id FROM shan_bets WHERE hand_id = ? AND user_id = ? AND status = 'held'`, [candidate.id, player.userId]);
    if (!held) {
      await retirePlayerSeat(tx, { handId: candidate.id, userId: player.userId });
      await advanceBotIfReady(tx, candidate.id, now);
      return;
    }
    const actions = playerActions(player.cards);
    if (actions.includes('stand')) await playerStand(tx, { handId: candidate.id, userId: player.userId, automatic: true });
    else if (actions.includes('draw')) await playerDraw(tx, { handId: candidate.id, userId: player.userId, automatic: true });
    else throw new Error('No legal Shan timeout action');
    await playLocalPublicBot(tx, candidate.id, null);
    await advanceBotIfReady(tx, candidate.id);
    await startNextLocalBot(tx, hand.room_id);
    });
  }
  const ledger = await one(db, "SELECT key FROM settings WHERE key = 'shan_house_ledger_enabled' AND value = '1'");
  const wallet = ledger ? await one(db, 'SELECT balance FROM shan_house_wallet WHERE id = 1') : null;
  const available = ledger ? (wallet?.balance ?? 0) : null;
  const humanHands = await all(db, `SELECT h.id, t.id AS turn_id, t.initial_bankroll FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id
    WHERE h.status = 'betting' AND t.status = 'active' AND t.banker_is_bot = 0 AND t.banker_taken_over = 0
      AND (SELECT COUNT(*) FROM shan_room_members m WHERE m.room_id = t.room_id) < 3
      AND NOT EXISTS (SELECT 1 FROM shan_bets b WHERE b.hand_id = h.id AND b.request_id = 'local_bot_hand_' || h.id || '_request')
      AND (? IS NULL OR EXISTS (SELECT 1 FROM settings s WHERE s.key = ? AND s.value = CAST(t.room_id AS TEXT)))`, [roomSettingKey, roomSettingKey]);
  for (const hand of humanHands) {
    if (available !== null && available < minimumBet(hand.initial_bankroll, await turnMinimumBetPercent(db, hand.turn_id)) * 3) continue;
    await withTransaction((tx) => addLocalPublicBotBet(tx, hand.id, roomSettingKey));
  }
  const candidates = await all(db, `SELECT h.id FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id
    WHERE t.status = 'active' AND t.banker_is_bot = 1 AND h.status IN ('betting', 'settled')
      AND h.id = (SELECT id FROM shan_hands WHERE turn_id = t.id ORDER BY hand_number DESC LIMIT 1)
      AND (? IS NULL OR EXISTS (SELECT 1 FROM settings s WHERE s.key = ? AND s.value = CAST(t.room_id AS TEXT)))`, [roomSettingKey, roomSettingKey]);
  for (const candidate of candidates) await withTransaction(async (tx) => {
    const hand = await one(tx, `SELECT h.id, h.status, h.settled_at, t.id AS turn_id, t.room_id, t.initial_bankroll, t.remaining_bankroll FROM shan_hands h
      JOIN shan_banker_turns t ON t.id = h.turn_id WHERE h.id = ? AND t.status = 'active' AND t.banker_is_bot = 1`, [candidate.id]);
    if (!hand) return;
    if (hand.status === 'betting') {
      const deadline = await localBotBettingDeadline(tx, hand.id, startedAt, roomSettingKey);
      if (deadline === null || now < deadline) return;
      await dealHand(tx, hand.id);
      await advanceBotIfReady(tx, hand.id);
      await startNextLocalBot(tx, hand.room_id);
    } else if (hand.status === 'settled' && hand.settled_at && now >= Math.max(sqliteTime(hand.settled_at), startedAt) + replayMs) {
      if (!canCoverMinimumBet(hand.initial_bankroll, hand.remaining_bankroll, await turnMinimumBetPercent(tx, hand.turn_id))) {
        await finishTestBotBanker(tx, hand.turn_id);
        await startNextLocalBot(tx, hand.room_id);
      } else {
        await openNextHand(tx, hand.turn_id);
      }
    }
  });
  // If a bot turn was postponed for insufficient house funds, resume it after
  // an admin tops up without rolling back the preceding completed game.
  const waiting = await all(db, `SELECT r.id FROM shan_rooms r
    WHERE r.status = 'open' AND NOT EXISTS
      (SELECT 1 FROM shan_banker_turns t WHERE t.room_id = r.id AND t.status = 'active')
      AND (SELECT COUNT(*) FROM shan_room_members m WHERE m.room_id = r.id) >= 1
      AND (? IS NULL OR EXISTS (SELECT 1 FROM settings s WHERE s.key = ? AND s.value = CAST(r.id AS TEXT)))`, [roomSettingKey, roomSettingKey]);
  for (const room of waiting) {
    const previous = await one(db, 'SELECT id FROM shan_banker_turns WHERE room_id = ? LIMIT 1', [room.id]);
    if (previous && !(await nextBanker(db, room.id))?.is_bot) continue;
    if (!previous && roomSettingKey !== null && !(await nextBanker(db, room.id))?.is_bot) continue;
    if (ledger) {
      const setting = await one(db, "SELECT value FROM settings WHERE key = 'shan_bot_settings'");
      const bankroll = setting ? JSON.parse(setting.value).bankroll : 50;
      const balance = await one(db, 'SELECT balance FROM shan_house_wallet WHERE id = 1');
      if (!balance || balance.balance < bankroll) continue;
    }
    await withTransaction(async (tx) => {
    if (roomSettingKey === null) {
      const previous = await one(tx, 'SELECT id FROM shan_banker_turns WHERE room_id = ? LIMIT 1', [room.id]);
      await startOnlinePublicBotIfNeeded(tx, room.id, { first: !previous });
    } else await startNextLocalBot(tx, room.id);
    });
  }
}

export function startLocalBotClock() {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try { await reconcileLocalBotClock(); }
    catch (error) { console.error('Local Shan bot clock failed:', error); }
    finally { running = false; }
  }, 1000);
  timer.unref();
  return () => clearInterval(timer);
}

export function startOnlineBotClock() {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try { if (await onlineShanEnabled(db)) await reconcileLocalBotClock(Date.now(), localClockStartedAt, null); }
    catch (error) { console.error('Online Shan bot clock failed:', error); }
    finally { running = false; }
  }, 1000);
  timer.unref();
  return () => clearInterval(timer);
}
