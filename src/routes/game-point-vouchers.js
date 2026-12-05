import { Router } from 'express';
import QRCode from 'qrcode';
import { z } from 'zod';
import { db, one, withTransaction } from '../db.js';
import { requireRole } from '../auth.js';
import { notFound } from '../errors.js';
import { gamePointsEnabled } from '../services/game-points.js';
import { VOUCHER_COLUMNS, createVouchers, listVouchers, voidVoucher } from '../services/game-point-vouchers.js';

// Game point cards (ဂိမ်းပွိုင့် ကဒ်): the admin prints a run of codes with their QR, sells them for
// cash, and the buyer redeems one in the app (POST /api/game-wallet/redeem) to load the points.
// Only the admin prints and cancels them — the points come out of the house's authority, not out of
// a master's or an agent's wallet.
export const router = Router();
router.use(requireRole('admin'));

const id = z.coerce.number().int().positive();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
// The QR holds the code itself, nothing else: any scanner app shows it, and the buyer can read it
// off the card by hand if the camera fails.
const qrDataUrl = (code, width = 240) =>
  QRCode.toDataURL(code, { errorCorrectionLevel: 'M', margin: 1, width, color: { dark: '#000000ff', light: '#ffffffff' } });
const withQr = async (vouchers, width) =>
  Promise.all(vouchers.map(async (voucher) => ({ ...voucher, qr: await qrDataUrl(voucher.code, width) })));

router.post('/', async (req, res) => {
  const body = z.object({
    points: z.number().int().positive().safe(),
    quantity: z.number().int().min(1).max(200).default(1),
    price: z.number().int().min(0).safe().nullish(),
    batch: z.string().trim().max(40).nullish(),
    note: z.string().trim().max(255).nullish(),
    expires_at: day.nullish(),
  }).strict().parse(req.body);

  const vouchers = await withTransaction((tx) => createVouchers(tx, {
    actorId: req.user.id,
    points: body.points,
    quantity: body.quantity,
    price: body.price ?? null,
    batch: body.batch || null,
    note: body.note || null,
    expiresAt: body.expires_at ?? null,
  }));
  await db.execute({
    sql: `INSERT INTO audit_logs (user_id, action, detail) VALUES (?, 'game_point_voucher.create', ?)`,
    args: [req.user.id, JSON.stringify({ points: body.points, quantity: vouchers.length, batch: body.batch || null, ids: vouchers.map((v) => v.id) })],
  });
  res.status(201).json({ vouchers: await withQr(vouchers, 320) });
});

router.get('/', async (req, res) => {
  if (!await gamePointsEnabled(db)) throw notFound('Game point wallet is unavailable');
  const q = z.object({
    status: z.enum(['active', 'redeemed', 'void']).optional(),
    batch: z.string().trim().max(40).optional(),
    search: z.string().trim().max(40).optional(),
    from: day.optional(),
    to: day.optional(),
    limit: z.coerce.number().int().min(1).max(500).default(200),
    // Printing a sheet needs the images; the plain list does not, so they are asked for.
    include_qr: z.enum(['0', '1']).default('0'),
  }).parse(req.query);
  const result = await listVouchers(db, q);
  res.json({
    ...result,
    vouchers: q.include_qr === '1' ? await withQr(result.vouchers.slice(0, 120), 200) : result.vouchers,
    qr_limit: 120,
  });
});

router.get('/:voucherId', async (req, res) => {
  const voucherId = id.parse(req.params.voucherId);
  const voucher = await one(db, `SELECT ${VOUCHER_COLUMNS} FROM game_point_vouchers WHERE id = ?`, [voucherId]);
  if (!voucher) throw notFound('That card was not found');
  res.json({ ...voucher, qr: await qrDataUrl(voucher.code, 420) });
});

// The card's QR as an image, for a print sheet or a mobile share. Both apps send the bearer token
// with the request, so an unsold code is never served to a stranger.
router.get('/:voucherId/qr.png', async (req, res) => {
  const voucherId = id.parse(req.params.voucherId);
  const width = z.coerce.number().int().min(120).max(1024).default(420).parse(req.query.size ?? 420);
  const voucher = await one(db, 'SELECT code FROM game_point_vouchers WHERE id = ?', [voucherId]);
  if (!voucher) throw notFound('That card was not found');
  const png = await QRCode.toBuffer(voucher.code, { errorCorrectionLevel: 'M', margin: 1, width, type: 'png' });
  res.set('content-type', 'image/png').set('cache-control', 'private, max-age=86400').send(png);
});

router.post('/:voucherId/void', async (req, res) => {
  const voucherId = id.parse(req.params.voucherId);
  const voucher = await withTransaction((tx) => voidVoucher(tx, { actorId: req.user.id, id: voucherId }));
  await db.execute({
    sql: `INSERT INTO audit_logs (user_id, action, detail) VALUES (?, 'game_point_voucher.void', ?)`,
    args: [req.user.id, JSON.stringify({ id: voucher.id, points: voucher.points, batch: voucher.batch })],
  });
  res.json(voucher);
});
