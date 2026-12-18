import { Router } from 'express';
import { z } from 'zod';
import { all, db, one } from '../db.js';
import { UPLINE_ROLES, loadViewableUser, readScope, requireRole, userScope } from '../auth.js';
import { assertTermVisible, visibleOwnerSql } from '../books.js';
import { notFound } from '../errors.js';

export const router = Router();

// Headline numbers for the dashboard, scoped to what the caller can see.
router.get('/overview', requireRole(...UPLINE_ROLES), async (req, res) => {
  const users = readScope(req.user, 'id');
  const tickets = readScope(req.user, 't.user_id');
  const folders = await visibleOwnerSql(db, req.user, 'f.master_id');
  const [accounts, terms, today] = await Promise.all([
    all(db, `SELECT role, COUNT(*) AS count, SUM(status = 'active') AS active, COALESCE(SUM(balance), 0) AS balance
             FROM users WHERE ${users.sql} GROUP BY role`, users.args),
    all(db, `SELECT t.status, COUNT(*) AS count FROM terms t LEFT JOIN term_folders f ON f.id = t.folder_id
             WHERE ${folders.sql} GROUP BY t.status`, folders.args),
    // buy_* are the positive figures of the day's အဝယ်: a purchase is stored negative, so it is
    // turned round here rather than being left to subtract itself out of `sales`.
    one(db, `SELECT COUNT(CASE WHEN t.kind = 'sale' THEN 1 END) AS tickets,
                    COALESCE(SUM(CASE WHEN t.kind = 'sale' THEN net_amount ELSE 0 END), 0) AS sales,
                    COUNT(CASE WHEN t.kind = 'purchase' THEN 1 END) AS buy_tickets,
                    -COALESCE(SUM(CASE WHEN t.kind = 'purchase' THEN net_amount ELSE 0 END), 0) AS buy_paid
             FROM tickets t WHERE t.status <> 'cancelled' AND date(t.created_at) = date('now') AND ${tickets.sql}`,
        tickets.args),
  ]);
  res.json({ accounts, terms, today });
});

// Sales vs. payout for a term, grouped by user or — for an admin or a master — by agent
// (tickets.agent_id, the account the bettor hangs under). user_id / agent_id narrow it to one
// person: with group_by=user, agent_id gives that agent's users one row each.
// folder_id in place of term_id: every term in that ဖိုင် at once, one row per person for the lot
// (the admin app's "အပါတ်စဥ် အားလုံး"). Exactly one of the two is required.
router.get('/summary', requireRole(...UPLINE_ROLES), async (req, res) => {
  const q = z
    .object({
      term_id: z.coerce.number().int().positive().optional(),
      folder_id: z.coerce.number().int().positive().optional(),
      group_by: z.enum(['user', 'agent']).default('user'),
      user_id: z.coerce.number().int().positive().optional(),
      agent_id: z.coerce.number().int().positive().optional(),
    })
    .refine((v) => (v.term_id === undefined) !== (v.folder_id === undefined), {
      message: 'term_id or folder_id is required (not both)',
    })
    .parse(req.query);
  const scope = readScope(req.user, 't.user_id');
  const key = q.group_by === 'agent' && req.user.role !== 'agent' ? 't.agent_id' : 't.user_id';
  const term = q.term_id === undefined ? 't.term_id IN (SELECT id FROM terms WHERE folder_id = ?)' : 't.term_id = ?';
  const where = [term, `t.status <> 'cancelled'`, scope.sql];
  const args = [q.term_id ?? q.folder_id, ...scope.args];
  for (const column of ['user_id', 'agent_id']) {
    if (q[column] !== undefined) { where.push(`t.${column} = ?`); args.push(q[column]); }
  }

  res.json(
    await all(
      db,
      // The sale columns keep their old meaning exactly; the buy_* ones are the အဝယ် beside them,
      // turned positive.  `profit` is the one figure that spans both and needs no CASE: a purchase
      // is stored with a negative net (paid out) and a negative win (collected back), so the plain
      // net - win over every row is already the house's result on the two sides together.
      `SELECT u.id, u.username, u.name,
              COUNT(CASE WHEN t.kind = 'sale' THEN t.id END) AS tickets,
              COALESCE(SUM(CASE WHEN t.kind = 'sale' THEN t.gross_amount ELSE 0 END), 0) AS gross,
              COALESCE(SUM(CASE WHEN t.kind = 'sale' THEN t.discount_amount ELSE 0 END), 0) AS discount,
              COALESCE(SUM(CASE WHEN t.kind = 'sale' THEN t.net_amount ELSE 0 END), 0) AS net,
              COALESCE(SUM(CASE WHEN t.kind = 'sale' THEN t.win_amount ELSE 0 END), 0) AS payout,
              COUNT(CASE WHEN t.kind = 'purchase' THEN t.id END) AS buy_tickets,
              -COALESCE(SUM(CASE WHEN t.kind = 'purchase' THEN t.gross_amount ELSE 0 END), 0) AS buy_gross,
              -COALESCE(SUM(CASE WHEN t.kind = 'purchase' THEN t.discount_amount ELSE 0 END), 0) AS buy_commission,
              -COALESCE(SUM(CASE WHEN t.kind = 'purchase' THEN t.net_amount ELSE 0 END), 0) AS buy_paid,
              -COALESCE(SUM(CASE WHEN t.kind = 'purchase' THEN t.win_amount ELSE 0 END), 0) AS buy_collected,
              SUM(t.net_amount) - SUM(t.win_amount) AS profit
       FROM tickets t JOIN users u ON u.id = ${key}
       WHERE ${where.join(' AND ')}
       GROUP BY u.id ORDER BY net DESC`,
      args
    )
  );
});

// One row per winning number after results have been settled.  This is the payout sheet shown to
// masters / agents: it keeps the winning bettor, slip and exact winning line together.
router.get('/payouts', requireRole(...UPLINE_ROLES), async (req, res) => {
  const { term_id: termId } = z.object({ term_id: z.coerce.number().int().positive() }).parse(req.query);
  const term = await one(db, 'SELECT id, folder_id FROM terms WHERE id = ?', [termId]);
  if (!term) throw notFound('Term not found');
  await assertTermVisible(db, req.user, term);
  const scope = readScope(req.user, 't.user_id');
  res.json(await all(
    db,
    // kind tells a payout from a collection: on an အဝယ် line the units and win_amount are
    // negative, which is the house taking money back from the account rather than paying it.
    `SELECT u.id AS user_id, u.username, u.name AS user_name, t.slip_no, t.kind,
            bt.code AS bet_type, ti.number, ti.units, ti.multiplier, ti.win_amount
     FROM ticket_items ti JOIN tickets t ON t.id = ti.ticket_id
     JOIN users u ON u.id = t.user_id JOIN bet_types bt ON bt.id = ti.bet_type_id
     WHERE ti.term_id = ? AND ti.is_winner = 1 AND ${scope.sql}
     ORDER BY t.kind, u.username, t.slip_no, ti.serial`,
    [termId, ...scope.args]
  ));
});

// Betting per term (the user apps' စာရင်း page). By default the signed-in account's own; with
// user_id an upline gets one account's — a user's own slips, or for an
// agent / master every slip of the users under it — with that account's ငွေရှင်း (the admin app's
// 👁 on a စာရင်း row).
router.get('/mine', async (req, res) => {
  const q = z
    .object({
      user_id: z.coerce.number().int().positive().optional(),
      game: z.enum(['2D', '3D']).optional(),
      cleared: z.enum(['0', '1']).optional(), // 1 = only terms marked ငွေရှင်းပြီး for me from above, 0 = only not yet
      limit: z.coerce.number().int().min(1).max(200).default(100),
    })
    .parse(req.query);
  const other = q.user_id && q.user_id !== req.user.id;
  const account = other ? await loadViewableUser(db, req.user, q.user_id) : req.user;
  // Own report: the caller's own slips. Another account: a user's own slips, or for an agent /
  // master the slips of every user under it.
  const bettors = !other || account.role === 'user' ? { sql: 't.user_id = ?', args: [account.id] } : userScope(account, 't.user_id');
  const where = [];
  const args = [account.id, ...bettors.args];
  if (q.game) { where.push('tm.game = ?'); args.push(q.game); }
  if (q.cleared) where.push(`c.term_id IS ${q.cleared === '1' ? 'NOT ' : ''}NULL`);
  args.push(q.limit);
  // cleared_at: when the admin marked this term ငွေရှင်းပြီး (settled up) for me, or null.
  res.json(
    await all(
      db,
      `SELECT t.term_id, tm.description, tm.game, tm.status, tm.draw_at, tm.close_at, tm.folder_id, f.name AS folder_name,
              COUNT(CASE WHEN t.kind = 'sale' THEN t.id END) AS tickets,
              COALESCE(SUM(CASE WHEN t.kind = 'sale' THEN t.gross_amount ELSE 0 END), 0) AS gross,
              COALESCE(SUM(CASE WHEN t.kind = 'sale' THEN t.discount_amount ELSE 0 END), 0) AS discount,
              COALESCE(SUM(CASE WHEN t.kind = 'sale' THEN t.net_amount ELSE 0 END), 0) AS net,
              COALESCE(SUM(CASE WHEN t.kind = 'sale' THEN t.win_amount ELSE 0 END), 0) AS win,
              COUNT(CASE WHEN t.kind = 'purchase' THEN t.id END) AS buy_tickets,
              -COALESCE(SUM(CASE WHEN t.kind = 'purchase' THEN t.gross_amount ELSE 0 END), 0) AS buy_gross,
              -COALESCE(SUM(CASE WHEN t.kind = 'purchase' THEN t.net_amount ELSE 0 END), 0) AS buy_received,
              -COALESCE(SUM(CASE WHEN t.kind = 'purchase' THEN t.win_amount ELSE 0 END), 0) AS buy_owed,
              -- result stays the account's own gain over both sides: it was paid for what the house
              -- bought from it (negative net) and owes on a winner (negative win), so win - net
              -- reads the same way for a sale and a purchase.
              SUM(t.win_amount) - SUM(t.net_amount) AS result,
              c.cleared_at
       FROM tickets t JOIN terms tm ON tm.id = t.term_id
       LEFT JOIN term_clearings c ON c.term_id = t.term_id AND c.account_id = ?
       LEFT JOIN term_folders f ON f.id = tm.folder_id
       WHERE ${bettors.sql} AND t.status <> 'cancelled' ${where.map((w) => `AND ${w}`).join(' ')}
       GROUP BY t.term_id
       ORDER BY COALESCE(tm.draw_at, tm.close_at, tm.created_at) DESC, t.term_id DESC
       LIMIT ?`,
      args
    )
  );
});
