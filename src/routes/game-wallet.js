import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { all, db, likeContains, withTransaction } from '../db.js';
import { UPLINE_ROLES, downlineScope, requireRole } from '../auth.js';
import { notFound } from '../errors.js';
import { cashoutFeePercent, cashoutGamePoints, gamePointBalance, gamePointsEnabled, purchaseGamePoints } from '../services/game-points.js';
import { shanPointsGameReady } from '../services/game-points.js';
import { onlineShanEnabled } from '../services/shan-online-public.js';
import { redeemVoucher } from '../services/game-point-vouchers.js';
import { config } from '../config.js';

export const router = Router();
const WALLET_ROLES = ['user', 'agent', 'master'];
router.get('/', requireRole(...WALLET_ROLES), async (req, res) => {
  if (!await gamePointsEnabled(db)) throw notFound('Game point wallet is unavailable');
  const balance = await gamePointBalance(db, req.user.id);
  const transactions = await all(db, 'SELECT id, delta, balance_after, type, note, created_at FROM game_point_transactions WHERE user_id = ? ORDER BY id DESC LIMIT 30', [req.user.id]);
  res.json({ balance, currency_per_point: 100, cashout_fee_percent: await cashoutFeePercent(db), transactions });
});
// A printed card is redeemed here: the code is the whole secret, so guessing is rate limited per
// address on top of the 60 bits of code. Points land in the game point wallet; no Ks move, the card
// was already paid for in cash.
const redeemLimiter = rateLimit({ windowMs: 60 * 1000, limit: 12, standardHeaders: 'draft-8', legacyHeaders: false });
router.post('/redeem', requireRole(...WALLET_ROLES), redeemLimiter, async (req, res) => {
  if (!await gamePointsEnabled(db)) throw notFound('Game point wallet is unavailable');
  const { code, request_id: requestId } = z.object({ code: z.string().trim().min(6).max(40), request_id: z.string() }).strict().parse(req.body);
  res.json(await withTransaction((tx) => redeemVoucher(tx, { userId: req.user.id, code, requestId })));
});

// Points back to money. The 5% the house keeps (or whatever the admin set) is shown to the player
// in the game room before they confirm, and taken off what lands in their lottery wallet.
router.post('/cashout', requireRole(...WALLET_ROLES), async (req, res) => {
  if (!await gamePointsEnabled(db)) throw notFound('Game point wallet is unavailable');
  const { points, request_id: requestId } = z.object({ points: z.number().int().positive().safe(), request_id: z.string() }).strict().parse(req.body);
  res.json(await withTransaction((tx) => cashoutGamePoints(tx, req.user.id, points, requestId)));
});

router.post('/purchase', requireRole(...WALLET_ROLES), async (req, res) => {
  const local = process.env.SHAN_LOCAL_GAME === '1' && process.env.NODE_ENV !== 'production' && config.dbUrl.startsWith('file:');
  if (!(local && await shanPointsGameReady(db)) && !await onlineShanEnabled(db)) throw notFound('Game point purchase is unavailable');
  const { points, request_id: requestId } = z.object({ points: z.number().int().positive().safe(), request_id: z.string() }).strict().parse(req.body);
  res.json(await withTransaction((tx) => purchaseGamePoints(tx, req.user.id, points, requestId)));
});

// ---------------------------------------------------------------- ဂိမ်းပွိုင့် ငွေစာရင်း (win / loss)
//
// What the game wallet did, per account: how much was staked, how much came back, and the account's
// own win or loss — with the tree the account sits in, so a master's or an agent's players can be
// read as a group. Points bought with Ks and points loaded off a card are shown too, but they are
// not part of the win or loss: that figure is the game's own result (stakes, winnings, refunds).
//
// Scope follows the account tree, and holds only what sits below the reader: the admin reads every
// player in the system, a master its own agents and their users, an agent its own users. The
// reader's own account is never one of the rows. Every account below is listed, played or not, so
// the report is the whole book rather than only today's busy seats.
const GAME_RESULT_TYPES = ['bet', 'win', 'refund'];
const GAME_TOPUP_TYPES = ['purchase', 'voucher'];
const reportDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

// Read existing point purchases; never duplicate them into upline wallets or change balances.
router.get('/report/transfers', requireRole(...UPLINE_ROLES), async (req, res) => {
  if (!await gamePointsEnabled(db)) throw notFound('Game point wallet is unavailable');
  const q = z.object({
    user_id: z.coerce.number().int().positive().optional(),
    from: reportDay.optional(), to: reportDay.optional(),
    limit: z.coerce.number().int().min(1).max(500).default(100),
  }).strict().parse(req.query);
  const scope = downlineScope(req.user, 'u.id');
  const where = [scope.sql, "u.role <> 'admin'", "t.type = 'purchase'"];
  const args = [...scope.args];
  if (q.user_id) { where.push('u.id = ?'); args.push(q.user_id); }
  if (q.from) { where.push('t.created_at >= ?'); args.push(`${q.from} 00:00:00`); }
  if (q.to) { where.push('t.created_at <= ?'); args.push(`${q.to} 23:59:59`); }
  args.push(q.limit);
  const transfers = await all(db, `SELECT t.id, t.user_id, u.username, u.name, u.name_mm,
    u.role, p.username AS parent_username, t.delta AS points, t.balance_after,
    t.created_at FROM game_point_transactions t JOIN users u ON u.id = t.user_id
    LEFT JOIN users p ON p.id = u.parent_id WHERE ${where.join(' AND ')}
    ORDER BY t.id DESC LIMIT ?`, args);
  res.json({ transfers });
});

router.get('/report', requireRole(...UPLINE_ROLES), async (req, res) => {
  if (!await gamePointsEnabled(db)) throw notFound('Game point wallet is unavailable');
  const q = z
    .object({
      role: z.enum(['master', 'agent', 'user']).optional(),
      master_id: z.coerce.number().int().positive().optional(),
      agent_id: z.coerce.number().int().positive().optional(),
      search: z.string().trim().max(50).optional(),
      from: reportDay.optional(),
      to: reportDay.optional(),
      // Every player in the tree is listed, whether they have played or not — a report of all the
      // accounts, not only the busy ones. played_only=1 narrows it to those with a wallet or a bet.
      played_only: z.enum(['0', '1']).default('0'),
      limit: z.coerce.number().int().min(1).max(2000).default(500),
    })
    .parse(req.query);

  // The window narrows the sums only; a wallet still shows the points it holds now.
  const windowSql = [];
  const windowArgs = [];
  if (q.from) { windowSql.push('created_at >= ?'); windowArgs.push(`${q.from} 00:00:00`); }
  if (q.to) { windowSql.push('created_at <= ?'); windowArgs.push(`${q.to} 23:59:59`); }

  const scope = downlineScope(req.user, 'u.id');
  const inner = [scope.sql, "u.role <> 'admin'"];
  const innerArgs = [...scope.args];
  if (q.role) { inner.push('u.role = ?'); innerArgs.push(q.role); }
  if (q.search) {
    const needle = likeContains(q.search);
    inner.push("(u.username LIKE ? ESCAPE '!' OR u.name LIKE ? ESCAPE '!' OR u.name_mm LIKE ? ESCAPE '!' OR u.phone LIKE ? ESCAPE '!')");
    innerArgs.push(needle, needle, needle, needle);
  }
  if (q.played_only === '1') inner.push('(w.user_id IS NOT NULL OR m.user_id IS NOT NULL)');
  const outer = ['1 = 1'];
  const outerArgs = [];
  if (q.master_id) { outer.push('master_id = ?'); outerArgs.push(q.master_id); }
  if (q.agent_id) { outer.push('agent_id = ?'); outerArgs.push(q.agent_id); }

  const sums = [...GAME_RESULT_TYPES, ...GAME_TOPUP_TYPES];
  const accounts = await all(
    db,
    `WITH moves AS (
        SELECT user_id,
               ${sums.map((type) => `SUM(CASE WHEN type = ? THEN delta ELSE 0 END) AS ${type}`).join(', ')},
               SUM(CASE WHEN type IN (${GAME_RESULT_TYPES.map(() => '?').join(', ')}) THEN delta ELSE 0 END) AS net,
               SUM(CASE WHEN type = 'bet' THEN 1 ELSE 0 END) AS hands,
               COUNT(*) AS movements, MAX(created_at) AS last_at
        FROM game_point_transactions
        ${windowSql.length ? `WHERE ${windowSql.join(' AND ')}` : ''}
        GROUP BY user_id)
      SELECT * FROM (
        SELECT u.id, u.username, u.name, u.name_mm, u.phone, u.role, u.status,
               COALESCE(w.balance, 0) AS balance, u.parent_id,
               p.username AS parent_username, p.role AS parent_role,
               CASE u.role WHEN 'master' THEN u.id WHEN 'agent' THEN p.id
                 ELSE CASE p.role WHEN 'master' THEN p.id WHEN 'agent' THEN g.id END END AS master_id,
               CASE u.role WHEN 'master' THEN u.username WHEN 'agent' THEN p.username
                 ELSE CASE p.role WHEN 'master' THEN p.username WHEN 'agent' THEN g.username END END AS master_username,
               CASE WHEN u.role = 'user' AND p.role = 'agent' THEN p.id END AS agent_id,
               CASE WHEN u.role = 'user' AND p.role = 'agent' THEN p.username END AS agent_username,
               ${sums.map((type) => `COALESCE(m.${type}, 0) AS ${type}`).join(', ')},
               COALESCE(m.net, 0) AS net, COALESCE(m.hands, 0) AS hands,
               COALESCE(m.movements, 0) AS movements, m.last_at
        FROM users u
        LEFT JOIN users p ON p.id = u.parent_id
        LEFT JOIN users g ON g.id = p.parent_id
        LEFT JOIN game_point_wallets w ON w.user_id = u.id
        LEFT JOIN moves m ON m.user_id = u.id
        WHERE ${inner.join(' AND ')})
      WHERE ${outer.join(' AND ')}
      ORDER BY net, CASE role WHEN 'master' THEN 0 WHEN 'agent' THEN 1 ELSE 2 END, username
      LIMIT ?`,
    [...sums, ...GAME_RESULT_TYPES, ...windowArgs, ...innerArgs, ...outerArgs, q.limit]
  );

  const sum = (key) => accounts.reduce((total, row) => total + Number(row[key] ?? 0), 0);
  res.json({
    accounts,
    totals: {
      accounts: accounts.length,
      masters: accounts.filter((row) => row.role === 'master').length,
      agents: accounts.filter((row) => row.role === 'agent').length,
      users: accounts.filter((row) => row.role === 'user').length,
      balance: sum('balance'),
      ...Object.fromEntries(sums.map((type) => [type, sum(type)])),
      net: sum('net'),
      hands: sum('hands'),
      movements: sum('movements'),
      // What the players are up or down together: the house stands on the other side of it.
      players_ahead: accounts.filter((row) => Number(row.net) > 0).length,
      players_behind: accounts.filter((row) => Number(row.net) < 0).length,
    },
    filters: { role: q.role ?? '', master_id: q.master_id ?? null, agent_id: q.agent_id ?? null, from: q.from ?? '', to: q.to ?? '', played_only: q.played_only, limit: q.limit },
  });
});
