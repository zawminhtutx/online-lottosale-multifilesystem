import { Router } from 'express';
import QRCode from 'qrcode';
import { z } from 'zod';
import { db, withTransaction } from '../db.js';
import { requireRole } from '../auth.js';
import { forbidden, notFound } from '../errors.js';
import { gamePointsEnabled } from '../services/game-points.js';
import { createVouchers, listVouchers, readVoucher, voidVoucher } from '../services/game-point-vouchers.js';

// Game point cards (ဂိမ်းပွိုင့် ကဒ်): a run of codes with their QR is printed, sold for cash, and the
// buyer redeems one in the app (POST /api/game-wallet/redeem) to load the points.
//
// The admin prints cards, and so does a master the admin has switched on
// (users.point_card_access) — selling points is the house's business, so the right is handed out one
// master at a time. A seller reaches only the cards it printed itself; the admin reaches every card
// and can read one seller's stock with created_by. Turning a master off leaves the cards it already
// printed valid, so nothing a buyer is holding stops working.
export const router = Router();
router.use(requireRole('admin', 'master'));
router.use((req, _res, next) => {
  if (req.user.role === 'admin' || Number(req.user.point_card_access) === 1) return next();
  next(forbidden('ဂိမ်းပွိုင့် ကဒ် ထုတ်ရောင်းခွင့် မရှိပါ — admin ကို ခွင့်ပြုပေးရန် ဆက်သွယ်ပါ'));
});
// null for the admin: every card. A master's own id: the cards it printed.
const ownerOf = (user) => (user.role === 'admin' ? null : user.id);

const id = z.coerce.number().int().positive();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
// The QR holds the code itself, nothing else: any scanner app shows it, and the buyer can read it
// off the card by hand if the camera fails.
const qrDataUrl = (code, width = 240) =>
  QRCode.toDataURL(code, { errorCorrectionLevel: 'M', margin: 1, width, color: { dark: '#000000ff', light: '#ffffffff' } });
const withQr = async (vouchers, width) =>
  Promise.all(vouchers.map(async (voucher) => ({ ...voucher, qr: await qrDataUrl(voucher.code, width) })));

async function ownCard(req) {
  const card = await readVoucher(db, id.parse(req.params.voucherId), { ownerId: ownerOf(req.user) });
  if (!card) throw notFound('That card was not found');
  return card;
}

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
    created_by: id.optional(),
    from: day.optional(),
    to: day.optional(),
    limit: z.coerce.number().int().min(1).max(500).default(200),
    // Printing a sheet needs the images; the plain list does not, so they are asked for.
    include_qr: z.enum(['0', '1']).default('0'),
  }).parse(req.query);
  const owner = ownerOf(req.user);
  const result = await listVouchers(db, { ...q, createdBy: owner ?? q.created_by });
  res.json({
    ...result,
    vouchers: q.include_qr === '1' ? await withQr(result.vouchers.slice(0, 120), 200) : result.vouchers,
    qr_limit: 120,
    // The dashboard hides the seller filter when there is nothing to choose.
    can_pick_seller: owner === null,
  });
});

router.get('/:voucherId', async (req, res) => {
  const card = await ownCard(req);
  res.json({ ...card, qr: await qrDataUrl(card.code, 420) });
});

// The card's QR as an image: the dashboard downloads or shares it, the admin app saves it to send
// in a chat. Both send the bearer token with the request, so an unsold code is never served to a
// stranger, and a master is served only its own cards.
router.get('/:voucherId/qr.png', async (req, res) => {
  const card = await ownCard(req);
  const width = z.coerce.number().int().min(120).max(1024).default(420).parse(req.query.size ?? 420);
  const png = await QRCode.toBuffer(card.code, { errorCorrectionLevel: 'M', margin: 1, width, type: 'png' });
  res
    .set('content-type', 'image/png')
    .set('content-disposition', `inline; filename="${card.code}.png"`)
    .set('cache-control', 'private, max-age=86400')
    .send(png);
});

router.post('/:voucherId/void', async (req, res) => {
  const voucherId = id.parse(req.params.voucherId);
  const voucher = await withTransaction((tx) => voidVoucher(tx, { actorId: req.user.id, id: voucherId, ownerId: ownerOf(req.user) }));
  await db.execute({
    sql: `INSERT INTO audit_logs (user_id, action, detail) VALUES (?, 'game_point_voucher.void', ?)`,
    args: [req.user.id, JSON.stringify({ id: voucher.id, points: voucher.points, batch: voucher.batch })],
  });
  res.json(voucher);
});
