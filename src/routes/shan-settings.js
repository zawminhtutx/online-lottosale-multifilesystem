import { Router } from 'express';
import { z } from 'zod';
import { all, db, one, withTransaction } from '../db.js';
import { requireRole } from '../auth.js';
import { currentShanFees, defaultShanFees } from '../services/shan-fees.js';
import { defaultShanRates, maxShanMultiplier, normalizeShanRates, SHAN_RATE_BOUNDS } from '../services/shan-rates.js';
import { moveShanHouseFunds } from '../services/shan-house-wallet.js';
import { canCoverMinimumBet } from '../services/shan-settlement.js';
import { badRequest } from '../errors.js';
import { onlineShanEnabled } from '../services/shan-online-public.js';
import { roomRentTerms } from '../services/shan-room-time.js';
import { bettingSeconds, nextHandSeconds, playerTurnSeconds } from '../services/shan-bet-policy.js';
import { cashoutFeePercent } from '../services/game-points.js';

export const router = Router();
const key = 'shan_bot_settings';
const rateField = (keyName) => z.number().int()
  .min(SHAN_RATE_BOUNDS[keyName][0]).max(SHAN_RATE_BOUNDS[keyName][1]).optional();
const schema = z.object({
  bankroll: z.number().int().min(50).max(1000000000),
  mode: z.enum(['auto', 'manual', 'target']),
  stand_at: z.number().int().min(0).max(9),
  catch_enabled: z.boolean(),
  player_win_target: z.number().int().min(40).max(60).optional(),
  draw_points: z.array(z.number().int().min(0).max(7)).max(8).refine((values) => new Set(values).size === values.length, 'Duplicate draw point').optional(),
  player_win_fee_percent: z.number().int().min(0).max(100).optional(),
  banker_profit_fee_percent: z.number().int().min(0).max(100).optional(),
  minimum_bet_percent: z.number().int().min(1).max(33).optional(),
  pair_times: rateField('pair_times'),
  three_suit_times: rateField('three_suit_times'),
  trips_times: rateField('trips_times'),
}).strict().refine((value) => value.mode !== 'target' || value.player_win_target !== undefined, { message: 'Target is required in target mode' });
// Initial values are placeholders for local testing; the admin can change them.
const defaults = {
  bankroll: 50, mode: 'auto', stand_at: 5, catch_enabled: true, minimum_bet_percent: 10,
  ...defaultShanFees, ...defaultShanRates,
};

router.get('/fees', requireRole('user', 'agent', 'master', 'admin'), async (_req, res) => res.json(await currentShanFees(db)));

// A hand still in play, or a stake still held, has to finish before the game can be shut: turning
// it off takes the game routes and the clock away, and held money must not be left behind them. A
// hand that is only taking bets, with none placed, holds nothing — the rooms read a live hand the
// same way (shan-online-public.js, shan-rooms.js), so it must not stand in the way of the switch
// either: one left behind by a clock that stopped would otherwise hold the game open for good.
const liveHandSql = `SELECT h.id FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id
  WHERE t.status = 'active' AND (h.status = 'playing'
    OR (h.status = 'betting' AND EXISTS (SELECT 1 FROM shan_bets b WHERE b.hand_id = h.id AND b.status = 'held'))) LIMIT 1`;
// Those empty betting hands are settled away as the game shuts, the way an emptied room settles its
// own (finishTestBotBanker), so the next hand is dealt fresh when the game is opened again.
const settleEmptyBettingHandsSql = `UPDATE shan_hands SET status = 'settled', settled_at = datetime('now')
  WHERE status = 'betting' AND turn_id IN (SELECT id FROM shan_banker_turns WHERE status = 'active')
    AND NOT EXISTS (SELECT 1 FROM shan_bets b WHERE b.hand_id = shan_hands.id AND b.status = 'held')`;

router.get('/game-mode', requireRole('admin'), async (_req, res) => {
  res.json({
    enabled: await onlineShanEnabled(db),
    // Whether a hand or a stake stands in the way of shutting it right now.
    busy: Boolean(await one(db, liveHandSql)),
    // The environment can force the game on; the switch below cannot override that.
    forced_on: process.env.SHAN_ONLINE_GAME === '1',
  });
});

router.post('/game-mode/enable', requireRole('admin'), async (_req, res) => {
  await withTransaction(async (tx) => {
    const version = await one(tx, "SELECT value FROM settings WHERE key = 'schema_version'");
    const ledger = await one(tx, "SELECT value FROM settings WHERE key = 'shan_house_ledger_enabled'");
    const points = await one(tx, "SELECT value FROM settings WHERE key = 'game_points_enabled'");
    if (Number(version?.value) < 35 || ledger?.value !== '1' || points?.value !== '1') {
      throw badRequest('Game mode prerequisites are not ready');
    }
    await tx.execute("INSERT INTO settings(key, value, updated_at) VALUES ('shan_online_game_enabled', '1', datetime('now')) ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = datetime('now')");
  });
  res.json({ enabled: true });
});

// Shutting the game: the routes and the clock go away with it, so nothing may still be in play.
// Settled hands and a paused banker turn are fine — they pick up again when it is turned back on,
// and so is a hand still waiting for its first bet (liveHandSql).
router.post('/game-mode/disable', requireRole('admin'), async (_req, res) => {
  await withTransaction(async (tx) => {
    if (await one(tx, liveHandSql)) throw badRequest('ကစားနေသော လက်များ ပြီးဆုံးပြီးမှ Game mode ပိတ်နိုင်ပါသည်');
    await tx.execute(settleEmptyBettingHandsSql);
    await tx.execute("INSERT INTO settings(key, value, updated_at) VALUES ('shan_online_game_enabled', '0', datetime('now')) ON CONFLICT(key) DO UPDATE SET value = '0', updated_at = datetime('now')");
  });
  res.json({ enabled: await onlineShanEnabled(db), forced_on: process.env.SHAN_ONLINE_GAME === '1' });
});

router.get('/house-wallet', requireRole('admin'), async (_req, res) => {
  const wallet = await one(db, 'SELECT balance FROM shan_house_wallet WHERE id = 1');
  const transactions = await all(db, 'SELECT id, type, amount, balance_after, actor_id, turn_id, note, created_at FROM shan_house_transactions ORDER BY id DESC LIMIT 50');
  res.json({ balance: wallet.balance, transactions });
});

router.post('/house-wallet/:action', requireRole('admin'), async (req, res) => {
  const type = z.enum(['deposit', 'withdraw']).parse(req.params.action);
  const { amount, request_id: requestId, note } = z.object({ amount: z.number().int().positive().max(1000000000),
    request_id: z.string().regex(/^[a-zA-Z0-9_-]{16,100}$/), note: z.string().trim().min(1).max(255) }).strict().parse(req.body);
  const result = await withTransaction((tx) => moveShanHouseFunds(tx, { requestId, type, amount, actorId: req.user.id, note }));
  res.json(result);
});

// Room rent and the cash-out fee. Each is a plain number in its own settings row, so they can be
// changed without touching the bot's own settings.
const roomSettingsSchema = z.object({
  hour_price: z.number().int().min(0).max(100000000),
  max_hours: z.number().int().min(1).max(24),
  cashout_fee_percent: z.number().int().min(0).max(100),
  // How long a hand takes bets. A player who stakes nothing by then sits the hand out, and a lone
  // player who stakes nothing is shown the door (shan-idle-bettors.js). Left out, it keeps the
  // window it has: this is also how the rent form saved it before the window existed.
  bet_seconds: z.number().int().min(5).max(180).optional(),
  // One move's time: a player's draw-or-stand, the banker's own move, and how long the next
  // banker's seat is held for them. Running out hands the move to the house.
  turn_seconds: z.number().int().min(5).max(120).optional(),
  // The pause between a hand settling and the next being dealt.
  next_hand_seconds: z.number().int().min(1).max(120).optional(),
}).strict();

router.get('/room-settings', requireRole('admin'), async (_req, res) => {
  const [terms, feePercent, betSeconds, turnSeconds, nextHand] = await Promise.all([roomRentTerms(db),
    cashoutFeePercent(db), bettingSeconds(db), playerTurnSeconds(db), nextHandSeconds(db)]);
  res.json({ ...terms, cashout_fee_percent: feePercent, bet_seconds: betSeconds,
    turn_seconds: turnSeconds, next_hand_seconds: nextHand });
});

router.put('/room-settings', requireRole('admin'), async (req, res) => {
  const body = roomSettingsSchema.parse(req.body);
  const rows = [
    ['shan_room_hour_price', String(body.hour_price)],
    ['shan_room_max_hours', String(body.max_hours)],
    ['game_point_cashout_fee_percent', String(body.cashout_fee_percent)],
    ...(body.bet_seconds === undefined ? [] : [['shan_bet_seconds', String(body.bet_seconds)]]),
    ...(body.turn_seconds === undefined ? [] : [['shan_turn_seconds', String(body.turn_seconds)]]),
    ...(body.next_hand_seconds === undefined ? [] : [['shan_next_hand_seconds', String(body.next_hand_seconds)]]),
  ];
  await withTransaction(async (tx) => {
    for (const [settingKey, value] of rows) {
      await tx.execute({ sql: `INSERT INTO settings(key, value, updated_at) VALUES (?, ?, datetime('now'))
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, args: [settingKey, value] });
    }
  });
  const [terms, feePercent, betSeconds, turnSeconds, nextHand] = await Promise.all([roomRentTerms(db),
    cashoutFeePercent(db), bettingSeconds(db), playerTurnSeconds(db), nextHandSeconds(db)]);
  res.json({ ...terms, cashout_fee_percent: feePercent, bet_seconds: betSeconds,
    turn_seconds: turnSeconds, next_hand_seconds: nextHand });
});

router.get('/settings', requireRole('admin'), async (_req, res) => {
  const row = await one(db, 'SELECT value FROM settings WHERE key = ?', [key]);
  if (!row) return res.json(defaults);
  // Older installations stored banker_mode here; it now belongs to each room.
  // Ignore only that legacy field when reading, while keeping request validation strict.
  const { banker_mode: _legacyBankerMode, ...stored } = JSON.parse(row.value);
  res.json({ ...defaults, ...schema.parse(stored) });
});

router.put('/settings', requireRole('admin'), async (req, res) => {
  const parsed = schema.parse(req.body);
  const currentFees = await currentShanFees(db);
  const previous = await one(db, 'SELECT value FROM settings WHERE key = ?', [key]);
  const legacy = previous ? JSON.parse(previous.value) : {};
  const priorRates = normalizeShanRates(legacy);
  const settings = {
    ...parsed,
    player_win_fee_percent: parsed.player_win_fee_percent ?? currentFees.player_win_fee_percent,
    banker_profit_fee_percent: parsed.banker_profit_fee_percent ?? currentFees.banker_profit_fee_percent,
    minimum_bet_percent: parsed.minimum_bet_percent ?? legacy.minimum_bet_percent ?? 10,
    pair_times: parsed.pair_times ?? priorRates.pair_times,
    three_suit_times: parsed.three_suit_times ?? priorRates.three_suit_times,
    trips_times: parsed.trips_times ?? priorRates.trips_times,
  };
  const maxMult = maxShanMultiplier(settings);
  if (!canCoverMinimumBet(settings.bankroll, settings.bankroll, settings.minimum_bet_percent, maxMult)) {
    throw badRequest('Bankroll is too small for the configured minimum and maximum multiplier');
  }
  await db.execute({
    sql: `INSERT INTO settings(key, value, updated_at) VALUES (?, ?, datetime('now'))
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    args: [key, JSON.stringify({ ...settings, ...(legacy.banker_mode === undefined ? {} : { banker_mode: legacy.banker_mode }) })],
  });
  res.json(settings);
});
