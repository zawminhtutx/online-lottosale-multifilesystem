import { randomUUID } from 'node:crypto';
import { one } from '../db.js';
import { holdBet } from './shan-bets.js';
import { bankerDoEndsHand, playerActions } from './shan-actions.js';
import { points } from './shan-cards.js';
import { playerDraw, playerStand } from './shan-deal.js';
import { minimumBet } from './shan-settlement.js';
import { isPublicShanRoom } from './shan-room.js';
import { maxShanMultiplier, ratesForShanRoom } from './shan-rates.js';
import { moveShanHouseFunds } from './shan-house-wallet.js';
import { applyGamePoints } from './game-points.js';
import { turnMinimumBetPercent } from './shan-bet-policy.js';

// Disposable local database only; this account is not a human, cannot log in,
// and its test balance is virtual. The caller owns the write transaction.
async function botId(tx, funded) {
  const key = funded ? 'shan_local_funded_bot_player_id' : 'shan_local_bot_player_id';
  const setting = await one(tx, 'SELECT value FROM settings WHERE key = ?', [key]);
  if (setting) return Number(setting.value);
  const bot = await one(tx, `INSERT INTO users(username, password_hash, role, name, balance)
    VALUES (?, '!', 'user', 'Bot', ?) RETURNING id`, [`local_bot_${randomUUID()}`, funded ? 0 : 1000000000]);
  await tx.execute({ sql: 'INSERT INTO settings(key, value) VALUES (?, ?)', args: [key, String(bot.id)] });
  return bot.id;
}

export async function addLocalPublicBotBet(tx, handId, roomSettingKey = 'shan_local_public_room') {
  // The bot sits down in the house's own rooms only: in a room a player opened the seats are the
  // players' own, and the one who opened it waits for the friends they asked (shan-room.js).
  if (!await handIsInPublicRoom(tx, handId)) return;
  const hand = await one(tx, `SELECT t.id AS turn_id, t.room_id, t.initial_bankroll, t.remaining_bankroll, t.banker_is_bot,
    (SELECT COUNT(*) FROM shan_room_members WHERE room_id = t.room_id) AS people
    FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id
    WHERE h.id = ? AND h.status = 'betting' AND t.status = 'active'
      AND (? IS NULL OR EXISTS (SELECT 1 FROM settings s WHERE s.key = ? AND s.value = CAST(t.room_id AS TEXT)))`, [handId, roomSettingKey, roomSettingKey]);
  if (!hand || hand.banker_is_bot || Number(hand.people) >= 3) return;
  if (await one(tx, 'SELECT id FROM shan_bets WHERE hand_id = ? AND request_id = ?', [handId, `local_bot_hand_${handId}_request`])) return;
  const funded = Boolean(await one(tx, "SELECT key FROM settings WHERE key = 'shan_house_ledger_enabled' AND value = '1'"));
  if (roomSettingKey !== 'shan_local_public_room' && !funded) throw new Error('House ledger is required for an online bot player');
  const stake = minimumBet(hand.initial_bankroll, await turnMinimumBetPercent(tx, hand.turn_id));
  // The house bot must reserve the table's actual maximum payout, not the old fixed 5× cap.
  const reserve = stake * maxShanMultiplier(await ratesForShanRoom(tx, hand.room_id));
  if (funded) {
    const wallet = await one(tx, 'SELECT balance FROM shan_house_wallet WHERE id = 1');
    if (!wallet || wallet.balance < reserve) return;
  }
  const userId = await botId(tx, funded);
  if (funded) {
    await moveShanHouseFunds(tx, { requestId: `shan_house_bot_player_hold_${handId}`, type: 'bankroll_hold',
      amount: reserve, turnId: hand.turn_id, note: `Bot player reserve for hand ${handId}` });
    await applyGamePoints(tx, userId, reserve, 'deposit', { note: `Shan local bot player ${handId}: house reserve` });
  }
  // Temporary membership lets the standard escrow checks run unchanged; the
  // virtual player must not count as a human seat in banker rotation.
  await tx.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [hand.room_id, userId] });
  await holdBet(tx, { handId, userId, stake, requestId: `local_bot_hand_${handId}_request` });
  await tx.execute({ sql: 'DELETE FROM shan_room_members WHERE room_id = ? AND user_id = ?', args: [hand.room_id, userId] });
}

// The room a hand is being played in, public or a player's own.
async function handIsInPublicRoom(tx, handId) {
  const row = await one(tx, 'SELECT t.room_id FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id WHERE h.id = ?', [handId]);
  return Boolean(row) && await isPublicShanRoom(tx, row.room_id);
}

export async function playLocalPublicBot(tx, handId, roomSettingKey = 'shan_local_public_room') {
  const settings = await tx.execute("SELECT value FROM settings WHERE key IN ('shan_local_bot_player_id', 'shan_local_funded_bot_player_id')");
  const botIds = new Set(settings.rows.map((row) => Number(row.value)));
  const hand = await one(tx, `SELECT h.private_state FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id
    WHERE h.id = ? AND h.status = 'playing' AND t.status = 'active' AND t.banker_is_bot = 0
      AND (? IS NULL OR EXISTS (SELECT 1 FROM settings s WHERE s.key = ? AND s.value = CAST(t.room_id AS TEXT)))`, [handId, roomSettingKey, roomSettingKey]);
  if (!hand) return;
  const state = JSON.parse(hand.private_state);
  const bot = state.players.find((p) => botIds.has(p.userId));
  if (!bot || bot.stood) return;
  // Nobody draws against a banker showing ဒို, the bot player included: the hand is over and the
  // banker settles it as it stands (shan-actions.js).
  if (bankerDoEndsHand(state.banker)) return;
  if (Object.hasOwn(state, 'actionTurnUserId') && state.actionTurnUserId !== bot.userId) return;
  const userId = bot.userId;
  const actions = playerActions(bot.cards);
  if (actions.includes('draw') && (!actions.includes('stand') || points(bot.cards) < 5)) await playerDraw(tx, { handId, userId, automatic: true });
  else await playerStand(tx, { handId, userId, automatic: true });
}
