import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { all, db, withTransaction } from '../db.js';
import { requireRole } from '../auth.js';
import { notFound } from '../errors.js';
import { gamePointBalance, gamePointsEnabled, purchaseGamePoints } from '../services/game-points.js';
import { shanPointsGameReady } from '../services/game-points.js';
import { onlineShanEnabled } from '../services/shan-online-public.js';
import { redeemVoucher } from '../services/game-point-vouchers.js';
import { config } from '../config.js';

export const router = Router();
router.use(requireRole('user', 'agent', 'master'));
router.get('/', async (req, res) => {
  if (!await gamePointsEnabled(db)) throw notFound('Game point wallet is unavailable');
  const balance = await gamePointBalance(db, req.user.id);
  const transactions = await all(db, 'SELECT id, delta, balance_after, type, note, created_at FROM game_point_transactions WHERE user_id = ? ORDER BY id DESC LIMIT 30', [req.user.id]);
  res.json({ balance, currency_per_point: 100, transactions });
});
// A printed card is redeemed here: the code is the whole secret, so guessing is rate limited per
// address on top of the 60 bits of code. Points land in the game point wallet; no Ks move, the card
// was already paid for in cash.
const redeemLimiter = rateLimit({ windowMs: 60 * 1000, limit: 12, standardHeaders: 'draft-8', legacyHeaders: false });
router.post('/redeem', redeemLimiter, async (req, res) => {
  if (!await gamePointsEnabled(db)) throw notFound('Game point wallet is unavailable');
  const { code, request_id: requestId } = z.object({ code: z.string().trim().min(6).max(40), request_id: z.string() }).strict().parse(req.body);
  res.json(await withTransaction((tx) => redeemVoucher(tx, { userId: req.user.id, code, requestId })));
});

router.post('/purchase', async (req, res) => {
  const local = process.env.SHAN_LOCAL_GAME === '1' && process.env.NODE_ENV !== 'production' && config.dbUrl.startsWith('file:');
  if (!(local && await shanPointsGameReady(db)) && !await onlineShanEnabled(db)) throw notFound('Game point purchase is unavailable');
  const { points, request_id: requestId } = z.object({ points: z.number().int().positive().safe(), request_id: z.string() }).strict().parse(req.body);
  res.json(await withTransaction((tx) => purchaseGamePoints(tx, req.user.id, points, requestId)));
});
