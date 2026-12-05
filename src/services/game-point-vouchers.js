import { randomInt } from 'node:crypto';
import { all, one } from '../db.js';
import { badRequest, notFound } from '../errors.js';
import { applyGamePoints, gamePointsEnabled } from './game-points.js';

// A voucher is a printed card: a code and its QR, sold for cash. Whoever holds the code may redeem
// it once, so the code is the whole secret — 12 characters out of this alphabet is 60 bits, and the
// alphabet leaves out the look-alikes (0/O, 1/I/L, U) so a code read off a card cannot be mistyped
// into another card's code.
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
const BODY_LENGTH = 12;
const GROUPS = 4;

const groups = (body) => body.match(new RegExp(`.{${GROUPS}}`, 'g')).join('-');

export function newVoucherCode() {
  let body = '';
  for (let i = 0; i < BODY_LENGTH; i += 1) body += ALPHABET[randomInt(ALPHABET.length)];
  return `GP-${groups(body)}`;
}

// Accepts what a buyer actually types or a scanner hands over: lower case, missing dashes, missing
// GP prefix, spaces. Returns the one stored form, or null when it cannot be a code at all.
export function normalizeVoucherCode(value) {
  const text = String(value ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  // The prefix is dropped only when it really is the prefix: a card's own twelve characters may
  // begin with G and P, and typing those without the prefix must still find the same card.
  const body = text.length === BODY_LENGTH + 2 && text.startsWith('GP') ? text.slice(2) : text;
  if (body.length !== BODY_LENGTH || [...body].some((character) => !ALPHABET.includes(character))) return null;
  return `GP-${groups(body)}`;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const VOUCHER_COLUMNS_V = `v.id, v.code, v.points, v.price, v.batch, v.note, v.status, v.created_by, v.created_at,
  v.expires_at, v.redeemed_by, v.redeemed_at, v.voided_by, v.voided_at,
  (SELECT username FROM users u WHERE u.id = v.created_by) AS created_by_username,
  (SELECT username FROM users u WHERE u.id = v.redeemed_by) AS redeemed_by_username`;
export const VOUCHER_COLUMNS = `id, code, points, price, batch, note, status, created_by, created_at,
  expires_at, redeemed_by, redeemed_at, voided_by, voided_at,
  (SELECT username FROM users u WHERE u.id = created_by) AS created_by_username,
  (SELECT username FROM users u WHERE u.id = redeemed_by) AS redeemed_by_username`;

// Prints a batch in one transaction: either every card of the run exists or none does, so a printed
// sheet can never hold a code the database does not know.
export async function createVouchers(tx, { actorId, points, quantity = 1, price = null, batch = null, note = null, expiresAt = null }) {
  if (!await gamePointsEnabled(tx)) throw notFound('Game point wallet is unavailable');
  if (!Number.isSafeInteger(points) || points <= 0) throw badRequest('Invalid point amount');
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 200) throw badRequest('Print between 1 and 200 cards at a time');
  if (price !== null && (!Number.isSafeInteger(price) || price < 0)) throw badRequest('Invalid price');
  if (expiresAt !== null && !DAY.test(expiresAt)) throw badRequest('Invalid expiry date');
  const created = [];
  for (let card = 0; card < quantity; card += 1) {
    // A code collision is astronomically unlikely; retrying keeps the batch whole if one happens.
    let row = null;
    for (let attempt = 0; attempt < 5 && !row; attempt += 1) {
      try {
        row = await one(tx, `INSERT INTO game_point_vouchers(code, points, price, batch, note, created_by, expires_at)
          VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING ${VOUCHER_COLUMNS}`,
          [newVoucherCode(), points, price, batch, note, actorId, expiresAt]);
      } catch (error) {
        if (!/UNIQUE/i.test(String(error?.message))) throw error;
      }
    }
    if (!row) throw badRequest('Could not allocate a card code');
    created.push(row);
  }
  return created;
}

// Redeeming is the money moment: the card is claimed and the points are credited in one
// transaction, and the claim is a conditional update, so two buyers racing on the same code can
// never both be paid. A repeat with the same request id returns the first result instead of paying
// twice (the wallet keeps request ids unique per user).
export async function redeemVoucher(tx, { userId, code, requestId }) {
  if (!await gamePointsEnabled(tx)) throw notFound('Game point wallet is unavailable');
  if (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{16,100}$/.test(requestId)) throw badRequest('Invalid request id');
  const normalized = normalizeVoucherCode(code);
  if (!normalized) throw badRequest('That card code is not valid');

  const prior = await one(tx, 'SELECT delta, balance_after, type, note FROM game_point_transactions WHERE user_id = ? AND request_id = ?', [userId, requestId]);
  if (prior) {
    if (prior.type !== 'voucher') throw badRequest('Request ID already used');
    return { code: normalized, points: Number(prior.delta), balance: Number(prior.balance_after), replay: true };
  }

  const claimed = await one(tx, `UPDATE game_point_vouchers
    SET status = 'redeemed', redeemed_by = ?, redeemed_at = datetime('now')
    WHERE code = ? AND status = 'active' AND (expires_at IS NULL OR expires_at >= date('now'))
    RETURNING id, points`, [userId, normalized]);
  if (!claimed) {
    // Say which of the four it is; a buyer holding a used card should not be told "no such card".
    const existing = await one(tx, 'SELECT status, expires_at FROM game_point_vouchers WHERE code = ?', [normalized]);
    if (!existing) throw notFound('That card was not found');
    if (existing.status === 'redeemed') throw badRequest('That card has already been used');
    if (existing.status === 'void') throw badRequest('That card has been cancelled');
    throw badRequest('That card has expired');
  }
  const points = Number(claimed.points);
  const balance = await applyGamePoints(tx, userId, points, 'voucher', { requestId, note: `Voucher ${normalized}` });
  return { code: normalized, voucher_id: Number(claimed.id), points, balance, replay: false };
}

// Cancels an unsold card (a misprint, or a sheet that went missing). A redeemed card cannot be
// cancelled — the points are already in a wallet.
// ownerId: a master may only touch the cards it printed itself. The admin passes null and reaches
// every card, whoever printed it.
export async function voidVoucher(tx, { actorId, id, ownerId = null }) {
  const own = ownerId === null ? '' : ' AND created_by = ?';
  const args = ownerId === null ? [actorId, id] : [actorId, id, ownerId];
  const row = await one(tx, `UPDATE game_point_vouchers SET status = 'void', voided_by = ?, voided_at = datetime('now')
    WHERE id = ? AND status = 'active'${own} RETURNING ${VOUCHER_COLUMNS}`, args);
  if (row) return row;
  const existing = await one(tx, `SELECT status FROM game_point_vouchers WHERE id = ?${own ? ' AND created_by = ?' : ''}`,
    ownerId === null ? [id] : [id, ownerId]);
  if (!existing) throw notFound('That card was not found');
  throw badRequest(existing.status === 'redeemed' ? 'A used card cannot be cancelled' : 'That card is already cancelled');
}

// One card, with the same ownership rule as the list.
export function readVoucher(client, id, { ownerId = null } = {}) {
  return one(client, `SELECT ${VOUCHER_COLUMNS} FROM game_point_vouchers
    WHERE id = ?${ownerId === null ? '' : ' AND created_by = ?'}`, ownerId === null ? [id] : [id, ownerId]);
}

// The printed stock with its figures: how many cards sit unsold, how many were sold, what they are
// worth. The counts are of the filtered list, so a batch can be read on its own.
export async function listVouchers(client, { status, batch, search, from, to, createdBy, limit = 200 }) {
  // Every column is written v.<name>, so one clause serves the list, its totals, the batch labels
  // and the sellers (that last one joins users).
  const where = ['1 = 1'];
  const args = [];
  if (createdBy) { where.push('v.created_by = ?'); args.push(createdBy); }
  if (status) { where.push('v.status = ?'); args.push(status); }
  if (batch) { where.push('v.batch = ?'); args.push(batch); }
  if (search) {
    const normalized = normalizeVoucherCode(search);
    where.push('v.code LIKE ?');
    args.push(normalized ? normalized : `%${String(search).toUpperCase().replace(/[^0-9A-Z-]/g, '')}%`);
  }
  if (from) { where.push('v.created_at >= ?'); args.push(`${from} 00:00:00`); }
  if (to) { where.push('v.created_at <= ?'); args.push(`${to} 23:59:59`); }
  const sql = `WHERE ${where.join(' AND ')}`;
  const [vouchers, totals, batches, sellers] = await Promise.all([
    all(client, `SELECT ${VOUCHER_COLUMNS_V} FROM game_point_vouchers v ${sql} ORDER BY v.id DESC LIMIT ?`, [...args, limit]),
    one(client, `SELECT COUNT(*) AS cards, COALESCE(SUM(v.points), 0) AS points,
        COALESCE(SUM(CASE WHEN v.status = 'active' THEN 1 ELSE 0 END), 0) AS active,
        COALESCE(SUM(CASE WHEN v.status = 'active' THEN v.points ELSE 0 END), 0) AS active_points,
        COALESCE(SUM(CASE WHEN v.status = 'redeemed' THEN 1 ELSE 0 END), 0) AS redeemed,
        COALESCE(SUM(CASE WHEN v.status = 'redeemed' THEN v.points ELSE 0 END), 0) AS redeemed_points,
        COALESCE(SUM(CASE WHEN v.status = 'void' THEN 1 ELSE 0 END), 0) AS void,
        COALESCE(SUM(CASE WHEN v.status = 'active' THEN COALESCE(v.price, 0) ELSE 0 END), 0) AS active_price,
        COALESCE(SUM(CASE WHEN v.status = 'redeemed' THEN COALESCE(v.price, 0) ELSE 0 END), 0) AS redeemed_price
      FROM game_point_vouchers v ${sql}`, args),
    all(client, `SELECT v.batch AS batch, COUNT(*) AS cards FROM game_point_vouchers v
      ${sql} AND v.batch IS NOT NULL AND v.batch <> '' GROUP BY v.batch ORDER BY MAX(v.id) DESC LIMIT 50`, args),
    // Who printed the cards in this list — the admin reads one master's stock with it.
    all(client, `SELECT v.created_by AS id, u.username, u.role, COUNT(*) AS cards
      FROM game_point_vouchers v JOIN users u ON u.id = v.created_by ${sql}
      GROUP BY v.created_by, u.username, u.role ORDER BY COUNT(*) DESC LIMIT 50`, args),
  ]);
  return { vouchers, totals, batches, sellers };
}
