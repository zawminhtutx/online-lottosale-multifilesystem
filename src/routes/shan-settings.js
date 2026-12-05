import { Router } from 'express';
import { z } from 'zod';
import { all, db, one, withTransaction } from '../db.js';
import { requireRole } from '../auth.js';
import { currentShanFees, defaultShanFees } from '../services/shan-fees.js';
import { moveShanHouseFunds } from '../services/shan-house-wallet.js';
import { canCoverMinimumBet } from '../services/shan-settlement.js';
import { badRequest } from '../errors.js';
import { onlineShanEnabled } from '../services/shan-online-public.js';
import { roomRentTerms } from '../services/shan-room-time.js';
import { cashoutFeePercent } from '../services/game-points.js';

export const router = Router();
const key = 'shan_bot_settings';
const schema = z.object({
  bankroll: z.number().int().min(50).max(1000000000),
  mode: z.enum(['auto', 'manual', 'target']),
  stand_at: z.number().int().min(0).max(9),
  catch_enabled: z.boolean(),
  player_win_target: z.number().int().min(40).max(60).optional(),
  draw_points: z.array(z.number().int().min(0).max(7)).max(8).refine((values) => new Set(values).size === values.length, 'Duplicate draw point').optional(),
  player_win_fee_percent: z.number().int().min(0).max(100).optional(),
  banker_profit_fee_percent: z.number().int().min(0).max(100).optional(),
  banker_mode: z.enum(['rotation', 'bot_only']).optional(),
  minimum_bet_percent: z.number().int().min(1).max(33).optional(),
}).strict().refine((value) => value.mode !== 'target' || value.player_win_target !== undefined, { message: 'Target is required in target mode' });
// Initial values are placeholders for local testing; the admin can change them.
const defaults = { bankroll: 50, mode: 'auto', stand_at: 5, catch_enabled: true, banker_mode: 'rotation', minimum_bet_percent: 10, ...defaultShanFees };

router.get('/fees', requireRole('user', 'agent', 'master', 'admin'), async (_req, res) => res.json(await currentShanFees(db)));

router.get('/game-mode', requireRole('admin'), async (_req, res) => {
  res.json({
    enabled: await onlineShanEnabled(db),
    // A hand still in play, or a bet still held, has to be settled before the game can be shut:
    // turning it off takes the game routes and the clock away, and a held stake must not be left
    // behind them. This says whether that is the case right now.
    busy: Boolean(await one(db, `SELECT h.id FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id
      WHERE t.status = 'active' AND (h.status <> 'settled'
        OR EXISTS (SELECT 1 FROM shan_bets b WHERE b.hand_id = h.id AND b.status = 'held')) LIMIT 1`)),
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
// Settled hands and a paused banker turn are fine — they pick up again when it is turned back on.
router.post('/game-mode/disable', requireRole('admin'), async (_req, res) => {
  await withTransaction(async (tx) => {
    const live = await one(tx, `SELECT h.id FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id
      WHERE t.status = 'active' AND (h.status <> 'settled'
        OR EXISTS (SELECT 1 FROM shan_bets b WHERE b.hand_id = h.id AND b.status = 'held')) LIMIT 1`);
    if (live) throw badRequest('ကစားနေသော လက်များ ပြီးဆုံးပြီးမှ Game mode ပိတ်နိုင်ပါသည်');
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
}).strict();

router.get('/room-settings', requireRole('admin'), async (_req, res) => {
  const [terms, feePercent] = await Promise.all([roomRentTerms(db), cashoutFeePercent(db)]);
  res.json({ ...terms, cashout_fee_percent: feePercent });
});

router.put('/room-settings', requireRole('admin'), async (req, res) => {
  const body = roomSettingsSchema.parse(req.body);
  const rows = [
    ['shan_room_hour_price', String(body.hour_price)],
    ['shan_room_max_hours', String(body.max_hours)],
    ['game_point_cashout_fee_percent', String(body.cashout_fee_percent)],
  ];
  await withTransaction(async (tx) => {
    for (const [settingKey, value] of rows) {
      await tx.execute({ sql: `INSERT INTO settings(key, value, updated_at) VALUES (?, ?, datetime('now'))
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, args: [settingKey, value] });
    }
  });
  const [terms, feePercent] = await Promise.all([roomRentTerms(db), cashoutFeePercent(db)]);
  res.json({ ...terms, cashout_fee_percent: feePercent });
});

router.get('/settings', requireRole('admin'), async (_req, res) => {
  const row = await one(db, 'SELECT value FROM settings WHERE key = ?', [key]);
  res.json(row ? { ...defaults, ...schema.parse(JSON.parse(row.value)) } : defaults);
});

router.put('/settings', requireRole('admin'), async (req, res) => {
  const parsed = schema.parse(req.body);
  const currentFees = await currentShanFees(db);
  const previous = await one(db, 'SELECT value FROM settings WHERE key = ?', [key]);
  const settings = { ...parsed, player_win_fee_percent: parsed.player_win_fee_percent ?? currentFees.player_win_fee_percent,
    banker_profit_fee_percent: parsed.banker_profit_fee_percent ?? currentFees.banker_profit_fee_percent,
    banker_mode: parsed.banker_mode ?? (previous ? JSON.parse(previous.value).banker_mode : null) ?? 'rotation',
    minimum_bet_percent: parsed.minimum_bet_percent ?? (previous ? JSON.parse(previous.value).minimum_bet_percent : null) ?? 10 };
  if (!canCoverMinimumBet(settings.bankroll, settings.bankroll, settings.minimum_bet_percent)) throw badRequest('Bankroll is too small for the configured minimum and maximum multiplier');
  await db.execute({
    sql: `INSERT INTO settings(key, value, updated_at) VALUES (?, ?, datetime('now'))
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    args: [key, JSON.stringify(settings)],
  });
  res.json(settings);
});
