import { Router } from 'express';
import { z } from 'zod';
import { all, db, likeContains, one, withTransaction } from '../db.js';
import { UPLINE_ROLES, loadDownlineUser, readScope, requireRole } from '../auth.js';
import { badRequest, forbidden } from '../errors.js';
import { depositTo, withdrawFrom } from '../services/wallet.js';

export const router = Router();

const moveSchema = z.object({
  user_id: z.number().int().positive(),
  amount: z.number().int().positive(),
  note: z.string().max(255).optional(),
});

// The admin's own cash only ever moves in and out of a master's wallet: the master hands it down to
// its agents and users itself. (The admin still sees and can suspend every account below.)
function assertAdminMovesMastersOnly(actor, target) {
  if (actor.role === 'admin' && target.role !== 'master') {
    throw forbidden('Admin သည် master အကောင့်များကိုသာ ငွေထည့် / ငွေထုတ် လုပ်နိုင်ပါသည် — agent / user ကို သက်ဆိုင်ရာ အထက်အကောင့်က ထည့်ပေးရပါမည်');
  }
}

// ငွေဖြည့် / ငွေသွင်း into any account in the caller's downline, however deep. The admin credits a
// master. A master credits its agents and users without spending its own balance. An agent hands
// over its own balance (see services/wallet.js).
router.post('/deposit', requireRole(...UPLINE_ROLES), async (req, res) => {
  const { user_id, amount, note } = moveSchema.parse(req.body);
  const balance = await withTransaction(async (tx) => {
    const target = await loadDownlineUser(tx, req.user, user_id);
    assertAdminMovesMastersOnly(req.user, target);
    return depositTo(tx, req.user, target, amount, note);
  });
  res.json({ user_id, balance });
});

// ငွေထုတ်: takes it back out of an account in the caller's downline. The admin takes it out of a
// master. A master takes it off an agent or user and does not keep it. An agent pulls it back into
// its own balance. Never below zero.
router.post('/withdraw', requireRole(...UPLINE_ROLES), async (req, res) => {
  const { user_id, amount, note } = moveSchema.parse(req.body);
  const balance = await withTransaction(async (tx) => {
    const target = await loadDownlineUser(tx, req.user, user_id);
    assertAdminMovesMastersOnly(req.user, target);
    return withdrawFrom(tx, req.user, target, amount, note);
  });
  res.json({ user_id, balance });
});

router.get('/transactions', async (req, res) => {
  const q = z
    .object({
      user_id: z.coerce.number().int().optional(),
      type: z.string().max(20).optional(),
      limit: z.coerce.number().int().min(1).max(500).default(100) })
    .parse(req.query);
  const scope = readScope(req.user, 'w.user_id');
  const where = [scope.sql];
  const args = [...scope.args];
  if (q.user_id) { where.push('w.user_id = ?'); args.push(q.user_id); }
  if (q.type) { where.push('w.type = ?'); args.push(q.type); }
  res.json(
    await all(
      db,
      `SELECT w.*, u.username FROM wallet_transactions w JOIN users u ON u.id = w.user_id
       WHERE ${where.join(' AND ')} ORDER BY w.id DESC LIMIT ?`,
      [...args, q.limit]
    )
  );
});

// ---------------------------------------------------------------- ငွေစာရင်း report
//
// One row per account, with the tree it hangs in (which master, which agent) and what moved through
// its wallet. The admin dashboard's Wallet report page reads this: the money has to be answerable
// per master and per agent, not only per account, so the upline ids travel with every row.
// parent_id chains the tree (users.parent_id): a user hangs under an agent or straight under a
// master, an agent under a master. The sums are signed exactly as wallet_transactions holds them
// (+ credit, − debit), so a row adds up to its own net.

const REPORT_TYPES = ['deposit', 'withdraw', 'transfer_in', 'transfer_out', 'bet', 'win', 'refund', 'commission', 'adjust'];
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

router.get('/report', requireRole(...UPLINE_ROLES), async (req, res) => {
  const q = z
    .object({
      role: z.enum(['master', 'agent', 'user']).optional(),
      master_id: z.coerce.number().int().positive().optional(),
      agent_id: z.coerce.number().int().positive().optional(),
      search: z.string().trim().max(50).optional(),
      from: day.optional(),
      to: day.optional(),
      limit: z.coerce.number().int().min(1).max(2000).default(500),
    })
    .parse(req.query);

  // The movement window narrows the sums only; an account with no movement in it still shows its
  // balance, so nothing in the tree goes missing from the report.
  const windowSql = [];
  const windowArgs = [];
  if (q.from) { windowSql.push('created_at >= ?'); windowArgs.push(`${q.from} 00:00:00`); }
  if (q.to) { windowSql.push('created_at <= ?'); windowArgs.push(`${q.to} 23:59:59`); }

  const scope = readScope(req.user, 'u.id');
  const inner = [scope.sql, "u.role <> 'admin'"];
  const innerArgs = [...scope.args];
  if (q.role) { inner.push('u.role = ?'); innerArgs.push(q.role); }
  if (q.search) {
    const needle = likeContains(q.search);
    inner.push("(u.username LIKE ? ESCAPE '!' OR u.name LIKE ? ESCAPE '!' OR u.name_mm LIKE ? ESCAPE '!' OR u.phone LIKE ? ESCAPE '!')");
    innerArgs.push(needle, needle, needle, needle);
  }
  const outer = ['1 = 1'];
  const outerArgs = [];
  if (q.master_id) { outer.push('master_id = ?'); outerArgs.push(q.master_id); }
  if (q.agent_id) { outer.push('agent_id = ?'); outerArgs.push(q.agent_id); }

  const accounts = await all(
    db,
    `WITH moves AS (
        SELECT user_id,
               ${REPORT_TYPES.map((type) => `SUM(CASE WHEN type = ? THEN amount ELSE 0 END) AS ${type}`).join(', ')},
               SUM(amount) AS net, COUNT(*) AS movements, MAX(created_at) AS last_at
        FROM wallet_transactions
        ${windowSql.length ? `WHERE ${windowSql.join(' AND ')}` : ''}
        GROUP BY user_id)
      SELECT * FROM (
        SELECT u.id, u.username, u.name, u.name_mm, u.phone, u.role, u.status, u.balance, u.unlimited,
               u.parent_id, p.username AS parent_username, p.role AS parent_role,
               CASE u.role WHEN 'master' THEN u.id WHEN 'agent' THEN p.id
                 ELSE CASE p.role WHEN 'master' THEN p.id WHEN 'agent' THEN g.id END END AS master_id,
               CASE u.role WHEN 'master' THEN u.username WHEN 'agent' THEN p.username
                 ELSE CASE p.role WHEN 'master' THEN p.username WHEN 'agent' THEN g.username END END AS master_username,
               CASE WHEN u.role = 'user' AND p.role = 'agent' THEN p.id END AS agent_id,
               CASE WHEN u.role = 'user' AND p.role = 'agent' THEN p.username END AS agent_username,
               ${REPORT_TYPES.map((type) => `COALESCE(m.${type}, 0) AS ${type}`).join(', ')},
               COALESCE(m.net, 0) AS net, COALESCE(m.movements, 0) AS movements, m.last_at
        FROM users u
        LEFT JOIN users p ON p.id = u.parent_id
        LEFT JOIN users g ON g.id = p.parent_id
        LEFT JOIN moves m ON m.user_id = u.id
        WHERE ${inner.join(' AND ')})
      WHERE ${outer.join(' AND ')}
      ORDER BY CASE role WHEN 'master' THEN 0 WHEN 'agent' THEN 1 ELSE 2 END,
               master_username, agent_username, username
      LIMIT ?`,
    [...REPORT_TYPES, ...windowArgs, ...innerArgs, ...outerArgs, q.limit]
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
      ...Object.fromEntries(REPORT_TYPES.map((type) => [type, sum(type)])),
      net: sum('net'),
      movements: sum('movements'),
    },
    filters: { role: q.role ?? '', master_id: q.master_id ?? null, agent_id: q.agent_id ?? null, from: q.from ?? '', to: q.to ?? '', limit: q.limit },
  });
});

// ---------------------------------------------------------------- ငွေ Transfer (float)
//
// Every account runs on a float: the money the account above it has handed it. The admin keeps its
// masters on one, a master its own agents and users, an agent its users ("ထည့်ပေးထားသော ငွေ").
// A balance then drifts with what its tree wins and loses. ငွေ Transfer squares it back onto the
// float — what sits over it is taken back, what is short is topped up — so it starts the next round
// with exactly the amount it was given.
//
// The float counts only what came from this very upline: the admin's cash in and out
// ('deposit' / 'withdraw'), and for a master / agent what it handed down itself
// ('transfer_in' / 'transfer_out' with the upline as the counterparty). A master's hand-out does
// not move the master's own balance. The squaring moves are
// written with float_reset = 1 and left out, so the float keeps the same figure however often it
// is squared.

const FLOAT_NOTE = 'ငွေ Transfer';
// ISO weekdays the upline squares up on, 1 = Monday … 7 = Sunday (e.g. "3,6"). The admin's are kept
// under the plain key, everyone else's under their own.
const floatDaysKey = (actor) => (actor.role === 'admin' ? 'float_transfer_days' : `float_transfer_days:${actor.id}`);
const parseDays = (value) => [...new Set(String(value ?? '').split(',').map(Number).filter((n) => n >= 1 && n <= 7))].sort();

// The accounts [actor] tops up, with their float and their balance. The admin's are its masters
// (its cash only moves in and out of those, see above); a master's and an agent's are the accounts
// straight under them, which are the ones they hand money to.
function floatRows(client, actor) {
  const admin = actor.role === 'admin';
  const sum = admin
    ? `SELECT SUM(w.amount) FROM wallet_transactions w
         WHERE w.user_id = u.id AND w.float_reset = 0 AND w.type IN ('deposit', 'withdraw')`
    : `SELECT SUM(w.amount) FROM wallet_transactions w
         WHERE w.user_id = u.id AND w.float_reset = 0 AND w.counterparty_id = ?
           AND w.type IN ('transfer_in', 'transfer_out')`;
  const where = admin ? `u.role = 'master'` : `u.parent_id = ? AND u.role <> 'admin'`;
  const args = admin ? [] : [actor.id, actor.id];
  return all(
    client,
    `SELECT u.id, u.username, u.name, u.name_mm, u.role, u.status, u.balance, u.unlimited,
            COALESCE((${sum}), 0) AS float_amount
     FROM users u WHERE ${where} AND u.status <> 'closed'
     ORDER BY CASE u.role WHEN 'master' THEN 0 WHEN 'agent' THEN 1 ELSE 2 END, u.username`,
    args
  );
}

// delta: what the upline has to move to put the account back on its float (+ top up, − take back).
const withDelta = (rows) => rows.map((r) => ({ ...r, delta: r.float_amount - r.balance }));

// The accounts with their float, their balance and the move that would square them up, plus the
// weekdays this upline does it on (the weekly check boxes).
router.get('/float-targets', requireRole(...UPLINE_ROLES), async (req, res) => {
  const [rows, setting] = await Promise.all([
    floatRows(db, req.user),
    one(db, 'SELECT value FROM settings WHERE key = ?', [floatDaysKey(req.user)]),
  ]);
  const accounts = withDelta(rows);
  // masters: the name this list had when only the admin had this page (admin app 1.0.13).
  res.json({ accounts, masters: accounts, days: parseDays(setting?.value) });
});

router.put('/float-days', requireRole(...UPLINE_ROLES), async (req, res) => {
  const { days } = z.object({ days: z.array(z.number().int().min(1).max(7)).max(7) }).parse(req.body);
  const value = parseDays(days.join(',')).join(',');
  await db.execute({
    sql: `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
          ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    args: [floatDaysKey(req.user), value],
  });
  res.json({ days: parseDays(value) });
});

// Squares the named accounts back onto their float. Each one is read again inside the transaction,
// so a balance that moved in the meantime is squared on its latest figure. Accounts already on
// their float are skipped, as is one whose float is negative (more has been taken out of it than
// was ever put in — there is no float to put it back on).
router.post('/float-reset', requireRole(...UPLINE_ROLES), async (req, res) => {
  const { user_ids } = z.object({ user_ids: z.array(z.number().int().positive()).min(1).max(200) }).parse(req.body);
  const wanted = new Set(user_ids);

  const results = await withTransaction(async (tx) => {
    const rows = withDelta(await floatRows(tx, req.user)).filter((r) => wanted.has(r.id));
    if (!rows.length) throw badRequest('အကောင့် မတွေ့ပါ');
    const movable = rows.filter((r) => r.float_amount >= 0 && r.delta !== 0);

    // An agent tops up out of its own balance, so the whole round is checked first — one account
    // short would otherwise leave the rest half done. A master fills balances directly.
    if (req.user.role === 'agent' && !req.user.unlimited) {
      const owed = movable.filter((r) => r.delta > 0).reduce((a, r) => a + r.delta, 0);
      const back = movable.filter((r) => r.delta < 0).reduce((a, r) => a - r.delta, 0);
      if (owed - back > req.user.balance) {
        throw badRequest(`လက်ကျန်ငွေ မလုံလောက်ပါ — ${owed - back} ကျပ် လိုအပ်ပြီး ${req.user.balance} ကျပ်သာ ရှိသည်`);
      }
    }

    const done = [];
    for (const account of rows) {
      if (account.float_amount < 0) {
        done.push({ ...account, moved: 0, skipped: 'float_negative' });
        continue;
      }
      if (account.delta === 0) {
        done.push({ ...account, moved: 0, skipped: 'on_float' });
        continue;
      }
      const target = { id: account.id, role: account.role };
      const balance = account.delta > 0
        ? await depositTo(tx, req.user, target, account.delta, `${FLOAT_NOTE} · ပြန်ဖြည့်`, { floatReset: true })
        : await withdrawFrom(tx, req.user, target, -account.delta, `${FLOAT_NOTE} · ပိုသည် နုတ်`, { floatReset: true });
      done.push({ ...account, moved: account.delta, balance });
    }
    return done;
  });

  await db.execute({
    sql: `INSERT INTO audit_logs (user_id, action, detail) VALUES (?, 'wallet.float_reset', ?)`,
    args: [req.user.id, JSON.stringify(results.map((r) => ({ id: r.id, moved: r.moved, skipped: r.skipped ?? null })))],
  });
  res.json({
    accounts: results,
    masters: results, // legacy name, see /float-targets
    moved: results.filter((r) => r.moved).length,
    deposited: results.filter((r) => r.moved > 0).reduce((a, r) => a + r.moved, 0),
    withdrawn: results.filter((r) => r.moved < 0).reduce((a, r) => a - r.moved, 0),
  });
});
