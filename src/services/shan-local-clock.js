import { all, db, one, withTransaction } from '../db.js';
import { notifyUsers } from '../live.js';
import { dealHand } from './shan-deal.js';
import { openNextHand } from './shan-hands.js';
import { advanceBotIfReady } from './shan-bot-turn.js';
import { startNextLocalBot } from './shan-local-rotation.js';
import { finishTestBotBanker } from './shan-banker.js';
import { bankerTurnIsOver } from './shan-settlement.js';
import { onlineShanEnabled, startOnlinePublicBotIfNeeded } from './shan-online-public.js';
import { addLocalPublicBotBet } from './shan-local-bot-player.js';
import { nextBanker } from './shan-rotation.js';
import { playerDraw, playerStand, retirePlayerSeat } from './shan-deal.js';
import { bankerDoEndsHand, playerActions } from './shan-actions.js';
import { playLocalPublicBot } from './shan-local-bot-player.js';
import { bettingSeconds, nextHandSeconds, playerTurnSeconds, turnMinimumBetPercent } from './shan-bet-policy.js';
import { kickIdleLoneBettor } from './shan-idle-bettors.js';
import { closeExpiredShanRooms } from './shan-room-time.js';
import { minimumBet } from './shan-settlement.js';
import { maxShanMultiplier, shanTurnRates } from './shan-rates.js';

export const localClockStartedAt = Date.now();
function sqliteTime(value) {
  const parsed = Date.parse(`${String(value).replace(' ', 'T')}Z`);
  if (!Number.isFinite(parsed)) throw new Error('Invalid Shan hand timestamp');
  return parsed;
}

// Two seconds after the last chip lands, so the table sees it go down and then the cards come out.
// Nobody waits out the rest of the betting window once there is nothing left to wait for.
const DEAL_AFTER_ALL_BETS_MS = 2000;

// When the clock deals a hand that is taking bets, or null when the hand is not one it watches.
//
// Two things end the betting, whichever comes first:
//  - every seat that can stake has staked → two seconds later the cards come out, however long the
//    admin's window still had to run;
//  - the window itself runs out → the seats that staked are dealt to and the rest sit the hand out
//    (shan-idle-bettors.js then shows a lone player who staked nothing the door).
//
// A seat that cannot stake is not waited for: the banker's own, one whose player is away
// (shan_absent_seat, shan-disconnected-seats.js), and one told to wait for the next hand.
async function bettingDeadline(tx, handId, startedAt, { roomSettingKey, botBankerOnly }) {
  const row = await one(tx, `SELECT h.created_at AS opened_at, MIN(b.created_at) AS first_bet, MAX(b.created_at) AS last_bet,
    COUNT(b.id) AS staked,
    (SELECT COUNT(*) FROM shan_room_members m WHERE m.room_id = t.room_id
      AND m.user_id <> COALESCE(t.banker_user_id, 0)
      AND (m.wait_for_hand_id IS NULL OR m.wait_for_hand_id <> h.id)
      AND NOT EXISTS (SELECT 1 FROM settings s
        WHERE s.key = 'shan_absent_seat:' || CAST(t.room_id AS TEXT) || ':' || CAST(m.user_id AS TEXT))
      AND NOT EXISTS (SELECT 1 FROM shan_bets own WHERE own.hand_id = h.id AND own.user_id = m.user_id
        AND own.status = 'held')) AS waiting
    FROM shan_hands h
    JOIN shan_banker_turns t ON t.id = h.turn_id
    LEFT JOIN shan_bets b ON b.hand_id = h.id AND b.status = 'held'
    WHERE h.id = ? AND h.status = 'betting' AND t.status = 'active'
      AND (? = 0 OR (t.banker_is_bot = 1 AND t.banker_taken_over = 0))
      AND (? IS NULL OR EXISTS (SELECT 1 FROM settings s WHERE s.key = ? AND s.value = CAST(t.room_id AS TEXT)))`,
    [handId, botBankerOnly ? 1 : 0, roomSettingKey, roomSettingKey]);
  // An aggregate with no GROUP BY answers with one all-null row when nothing matched, so the hand's
  // own opening time — never null on a real row — is what says whether this is such a hand at all.
  if (!row?.opened_at) return null;
  // Something staked, and no seat still being waited on: the cards come out two seconds later.
  if (Number(row.staked) > 0 && Number(row.waiting) === 0) {
    return Math.max(sqliteTime(row.last_bet), startedAt) + DEAL_AFTER_ALL_BETS_MS;
  }
  const bettingMs = (await bettingSeconds(tx)) * 1000;
  return Math.max(sqliteTime(row.first_bet ?? row.opened_at), startedAt) + bettingMs;
}

// The bot banker's own hands, and the countdown the table shows (routes/shan-game-view.js).
export const localBotBettingDeadline = (tx, handId, startedAt = localClockStartedAt, roomSettingKey = 'shan_local_public_room') =>
  bettingDeadline(tx, handId, startedAt, { roomSettingKey, botBankerOnly: true });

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
    // A banker showing ဒို has ended the hand: nobody draws against it, so this seat has nothing to
    // decide. A hand dealt since that rule stands every seat at the deal (shan-deal.js) and never
    // reaches here; one dealt before it can still be waiting on a seat that may not move, so the
    // seat is closed and the hand goes on to the banker.
    if (bankerDoEndsHand(current.banker)) {
      await retirePlayerSeat(tx, { handId: candidate.id, userId: player.userId });
      await advanceBotIfReady(tx, candidate.id, now);
      await startNextLocalBot(tx, hand.room_id);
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
    const maxMult = maxShanMultiplier(await shanTurnRates(db, hand.turn_id));
    if (available !== null && available < minimumBet(hand.initial_bankroll, await turnMinimumBetPercent(db, hand.turn_id)) * maxMult) continue;
    await withTransaction((tx) => addLocalPublicBotBet(tx, hand.id, roomSettingKey));
  }
  // A human banker is not left holding the table up. Two backstops, both at the window the admin
  // set: the hand is dealt for them once betting closes, and once every player has acted and their
  // own move runs out the house takes the banker's chair (banker_taken_over, the same path a
  // disconnected banker takes — their bankroll goes back, less the usual fee).
  const humanBanker = await all(db, `SELECT h.id, h.status, h.private_state, h.created_at, t.id AS turn_id, t.room_id
    FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id
    WHERE h.status IN ('betting', 'playing') AND t.status = 'active' AND t.banker_is_bot = 0 AND t.banker_taken_over = 0
      AND (? IS NULL OR EXISTS (SELECT 1 FROM settings s WHERE s.key = ? AND s.value = CAST(t.room_id AS TEXT)))`,
    [roomSettingKey, roomSettingKey]);
  for (const candidate of humanBanker) {
    if (candidate.status === 'betting') {
      // The same rule as the bot's: all stakes in, two seconds, deal. A banker at their phone deals
      // before that themselves; one who is not does not hold the table up (and keeps their seat).
      const deadline = await bettingDeadline(db, candidate.id, startedAt, { roomSettingKey, botBankerOnly: false });
      if (deadline === null || now < deadline) continue;
      await withTransaction(async (tx) => {
        const hand = await one(tx, `SELECT h.id FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id
          WHERE h.id = ? AND h.status = 'betting' AND t.status = 'active' AND t.banker_taken_over = 0
            AND EXISTS (SELECT 1 FROM shan_bets b WHERE b.hand_id = h.id AND b.status = 'held')`, [candidate.id]);
        if (hand) await dealHand(tx, hand.id);
      });
      continue;
    }
    const state = JSON.parse(candidate.private_state);
    if (!Number.isSafeInteger(state.bankerDeadlineMs) || now < state.bankerDeadlineMs) continue;
    await withTransaction(async (tx) => {
      const hand = await one(tx, `SELECT h.id, t.id AS turn_id FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id
        WHERE h.id = ? AND h.status = 'playing' AND t.status = 'active' AND t.banker_is_bot = 0 AND t.banker_taken_over = 0`, [candidate.id]);
      if (!hand) return;
      await tx.execute({ sql: 'UPDATE shan_banker_turns SET banker_taken_over = 1 WHERE id = ?', args: [hand.turn_id] });
      await advanceBotIfReady(tx, hand.id, now);
    });
  }
  const candidates = await all(db, `SELECT h.id FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id
    WHERE t.status = 'active' AND t.banker_is_bot = 1 AND h.status IN ('betting', 'settled')
      AND h.id = (SELECT id FROM shan_hands WHERE turn_id = t.id ORDER BY hand_number DESC LIMIT 1)
      AND (? IS NULL OR EXISTS (SELECT 1 FROM settings s WHERE s.key = ? AND s.value = CAST(t.room_id AS TEXT)))`, [roomSettingKey, roomSettingKey]);
  for (const candidate of candidates) {
  let kicked = null;
  await withTransaction(async (tx) => {
    const hand = await one(tx, `SELECT h.id, h.status, h.settled_at, t.id AS turn_id, t.room_id, t.initial_bankroll, t.remaining_bankroll FROM shan_hands h
      JOIN shan_banker_turns t ON t.id = h.turn_id WHERE h.id = ? AND t.status = 'active' AND t.banker_is_bot = 1`, [candidate.id]);
    if (!hand) return;
    if (hand.status === 'betting') {
      const deadline = await localBotBettingDeadline(tx, hand.id, startedAt, roomSettingKey);
      if (deadline === null || now < deadline) return;
      // Seats without a stake are simply left out of the deal. With nothing staked at all there is
      // no hand to deal: a lone player is shown the door and the game stops there.
      if (!(await one(tx, `SELECT id FROM shan_bets WHERE hand_id = ? AND status = 'held' LIMIT 1`, [hand.id]))) {
        kicked = await kickIdleLoneBettor(tx, { handId: hand.id });
        return;
      }
      await dealHand(tx, hand.id);
      await advanceBotIfReady(tx, hand.id);
      await startNextLocalBot(tx, hand.room_id);
    } else if (hand.status === 'settled' && hand.settled_at &&
        now >= Math.max(sqliteTime(hand.settled_at), startedAt) + (await nextHandSeconds(tx)) * 1000) {
      if (bankerTurnIsOver(hand.remaining_bankroll)) {
        await finishTestBotBanker(tx, hand.turn_id);
        await startNextLocalBot(tx, hand.room_id);
      } else {
        await openNextHand(tx, hand.turn_id);
      }
    }
  });
  // Outside the transaction: whoever is left in the room hears that the seat went.
  if (kicked) {
    const recipients = await all(db, 'SELECT user_id FROM shan_room_members WHERE room_id = ?', [kicked.roomId]);
    notifyUsers([...recipients.map((row) => row.user_id), kicked.userId], 'player_left',
      { room_id: kicked.roomId, user_id: kicked.userId, reason: 'no_bet' });
  }
  }
  // If a bot turn was postponed for insufficient house funds, resume it after
  // an admin tops up without rolling back the preceding completed game.
  const waiting = await all(db, `SELECT r.id FROM shan_rooms r
    WHERE r.status = 'open' AND NOT EXISTS
      (SELECT 1 FROM shan_banker_turns t WHERE t.room_id = r.id AND t.status = 'active')
      AND (SELECT COUNT(*) FROM shan_room_members m WHERE m.room_id = r.id) >= 1
      AND (? IS NULL OR EXISTS (SELECT 1 FROM settings s WHERE s.key = ? AND s.value = CAST(r.id AS TEXT)))`, [roomSettingKey, roomSettingKey]);
  for (const room of waiting) {
    const previous = await one(db, 'SELECT id FROM shan_banker_turns WHERE room_id = ? LIMIT 1', [room.id]);
    // The seat is the next banker's to take (POST /rooms/:id/banker), but only for as long as the
    // move window: a player who never sits down would otherwise hold the room with no hand at all,
    // so once their time is up the house banks the next game and the rotation carries on past them.
    const seatHeldForHuman = async () => {
      if ((await nextBanker(db, room.id))?.is_bot) return false;
      const last = await one(db, `SELECT finished_at FROM shan_banker_turns WHERE room_id = ? AND status = 'finished'
        AND finished_at IS NOT NULL ORDER BY id DESC LIMIT 1`, [room.id]);
      if (!last) return true;
      return now < Math.max(sqliteTime(last.finished_at), startedAt) + (await playerTurnSeconds(db)) * 1000;
    };
    const seatPassed = Boolean(previous) && !(await nextBanker(db, room.id))?.is_bot;
    if (previous && await seatHeldForHuman()) continue;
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
      await startOnlinePublicBotIfNeeded(tx, room.id, { first: !previous, seatPassed });
    } else await startNextLocalBot(tx, room.id, { seatPassed });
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
