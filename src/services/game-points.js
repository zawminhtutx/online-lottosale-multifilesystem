import { all, one } from '../db.js';
import { badRequest, notFound } from '../errors.js';
import { applyBalance } from './wallet.js';

// Old isolated test fixtures remain readable; online game must require v34.
export async function gamePointsEnabled(tx) {
  return Boolean(await one(tx, "SELECT key FROM settings WHERE key = 'game_points_enabled' AND value = '1'"));
}
export async function shanPointsGameReady(tx) {
  const version = await one(tx, "SELECT value FROM settings WHERE key = 'schema_version'");
  return Number(version?.value) >= 35 && await gamePointsEnabled(tx);
}

export async function gamePointBalance(tx, userId) {
  if (!await gamePointsEnabled(tx)) return Number((await one(tx, 'SELECT balance FROM users WHERE id = ?', [userId]))?.balance ?? 0);
  return Number((await one(tx, 'SELECT balance FROM game_point_wallets WHERE user_id = ?', [userId]))?.balance ?? 0);
}

// Seat labels at the table show every player's spendable points, so the
// balances of a room's members are read in one query instead of per seat.
export async function gamePointBalances(tx, userIds) {
  const ids = [...new Set(userIds.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0))];
  if (!ids.length) return new Map();
  const placeholders = ids.map(() => '?').join(', ');
  const sql = await gamePointsEnabled(tx)
    ? `SELECT user_id, balance FROM game_point_wallets WHERE user_id IN (${placeholders})`
    : `SELECT id AS user_id, balance FROM users WHERE id IN (${placeholders})`;
  const rows = await all(tx, sql, ids);
  return new Map(rows.map((row) => [Number(row.user_id), Number(row.balance ?? 0)]));
}

// What cashing points back out to the lottery wallet keeps, in percent (the admin sets it).
export async function cashoutFeePercent(tx) {
  const row = await one(tx, "SELECT value FROM settings WHERE key = 'game_point_cashout_fee_percent'");
  const percent = Number(row?.value);
  return Number.isSafeInteger(percent) && percent >= 0 && percent <= 100 ? percent : 5;
}

export async function applyGamePoints(tx, userId, delta, type, extra = {}) {
  if (!Number.isSafeInteger(delta)) throw badRequest('Invalid point amount');
  if (!await gamePointsEnabled(tx)) return applyBalance(tx, userId, delta, type, extra);
  await tx.execute({ sql: 'INSERT OR IGNORE INTO game_point_wallets(user_id) VALUES (?)', args: [userId] });
  const row = await one(tx, `UPDATE game_point_wallets SET balance = balance + ?, updated_at = datetime('now')
    WHERE user_id = ? AND balance + ? >= 0 AND balance + ? <= 9007199254740991 RETURNING balance`, [delta, userId, delta, delta]);
  if (!row) throw badRequest('Insufficient game points or balance limit exceeded');
  await tx.execute({ sql: 'INSERT INTO game_point_transactions(user_id, delta, balance_after, type, request_id, note) VALUES (?, ?, ?, ?, ?, ?)',
    args: [userId, delta, row.balance, type, extra.requestId ?? null, extra.note ?? null] });
  return Number(row.balance);
}

export async function purchaseGamePoints(tx, userId, points, requestId) {
  if (!await gamePointsEnabled(tx)) throw notFound('Game point wallet is unavailable');
  if (!Number.isSafeInteger(points) || points <= 0 || points > Math.floor(Number.MAX_SAFE_INTEGER / 100) ||
      typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{16,100}$/.test(requestId)) throw badRequest('Invalid point purchase');
  const prior = await one(tx, 'SELECT delta, balance_after, type FROM game_point_transactions WHERE user_id = ? AND request_id = ?', [userId, requestId]);
  if (prior) {
    if (prior.type !== 'purchase' || prior.delta !== points) throw badRequest('Request ID already used');
    return { points, balance: Number(prior.balance_after), replay: true };
  }
  const cost = points * 100;
  // Never use unlimited lottery credit for purchasing game points.
  await applyBalance(tx, userId, -cost, 'withdraw', { note: `Game point purchase ${requestId}: ${points} points` });
  const balance = await applyGamePoints(tx, userId, points, 'purchase', { requestId, note: `Purchased for ${cost}` });
  return { points, cost, balance, replay: false };
}

// Points go back to the lottery wallet at the same rate they were bought at — 100 Ks a point — less
// the cash-out fee. The player is told the fee before this is called; it is taken off what they
// receive, never added to what they give up, so the figures on screen are the figures that move.
export async function cashoutGamePoints(tx, userId, points, requestId) {
  if (!await gamePointsEnabled(tx)) throw notFound('Game point wallet is unavailable');
  if (!Number.isSafeInteger(points) || points <= 0 || points > Math.floor(Number.MAX_SAFE_INTEGER / 100) ||
      typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{16,100}$/.test(requestId)) throw badRequest('Invalid point cash-out');
  const prior = await one(tx, 'SELECT delta, balance_after, type, note FROM game_point_transactions WHERE user_id = ? AND request_id = ?', [userId, requestId]);
  if (prior) {
    if (prior.type !== 'cashout' || prior.delta !== -points) throw badRequest('Request ID already used');
    return { points, balance: Number(prior.balance_after), replay: true };
  }
  const percent = await cashoutFeePercent(tx);
  const gross = points * 100;
  const fee = Math.floor((gross * percent) / 100);
  const credited = gross - fee;
  const balance = await applyGamePoints(tx, userId, -points, 'cashout', { requestId, note: `Cash-out ${points} points: ${credited} Ks after ${percent}% fee` });
  const wallet = await applyBalance(tx, userId, credited, 'deposit', { note: `Game point cash-out ${requestId}: ${points} points, fee ${fee}` });
  return { points, gross, fee, fee_percent: percent, credited, balance, wallet_balance: wallet, replay: false };
}
