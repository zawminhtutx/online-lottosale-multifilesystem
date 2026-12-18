import { one } from '../db.js';
import { badRequest } from '../errors.js';

// SQL: is this Buy slip one the wallet never paid for?  [t] is the tickets table's name or alias.
// Lay-offs entered before migration 055 were settled outside the system: they became B slips, but
// no money was credited for them.  Taking it "back" on a cancel, or charging their winners, would
// debit a dealer for money they were never given here, so such a slip never moves a balance.
// placePurchaseTicket writes the row looked for in the same transaction as every slip it makes.
export const offWallet = (t) => `(${t}.kind = 'purchase' AND NOT EXISTS (SELECT 1 FROM wallet_transactions paid
  WHERE paid.user_id = ${t}.user_id AND paid.ticket_id = ${t}.id AND paid.note = 'Buy slip ' || ${t}.slip_no))`;

// Changes a balance inside an open transaction and records it in the ledger.
// A debit that would make the balance negative is rejected, unless extra.allowCredit is set
// and the account is unlimited (it then goes negative = credit owed). Bets, a master's / agent's
// hand-outs to their downline, and every reversal of a slip (cancel, edit, line removed, term
// deleted) use credit - a Buy slip's net is negative, so undoing one is itself a debit, and the
// dealer it belongs to is normally in credit already. Withdrawals never do.
export async function applyBalance(tx, userId, delta, type, extra = {}) {
  const row = await one(
    tx,
    `UPDATE users SET balance = balance + ?, updated_at = datetime('now')
     WHERE id = ? AND (? >= 0 OR balance + ? >= 0 OR (? = 1 AND unlimited = 1))
     RETURNING balance`,
    // Money paid in (refunds, wins, deposits) always goes through, even onto a negative balance
    // (an unlimited wallet that bet on credit); only money taken out is checked.
    [delta, userId, delta, delta, extra.allowCredit ? 1 : 0]
  );
  if (!row) throw badRequest('Insufficient balance');

  await tx.execute({
    sql: `INSERT INTO wallet_transactions
            (user_id, type, amount, balance_after, ticket_id, counterparty_id, note, created_by, float_reset)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      userId, type, delta, row.balance,
      extra.ticketId ?? null, extra.counterpartyId ?? null, extra.note ?? null, extra.createdBy ?? null,
      // floatReset: a ငွေ Transfer move, left out of the master's float (see routes/wallet.js).
      extra.floatReset ? 1 : 0,
    ],
  });
  return row.balance;
}

// Money the admin puts on a master is a plain credit ('deposit' / 'withdraw'). A master fills its
// agents and the users under it the same way: the target is credited or debited and the master's
// own balance is not used, because the master puts that money in itself. An agent still hands over
// its own balance ('transfer_out' / 'transfer_in'). The target's rows stay transfer_in / transfer_out
// with the master as counterparty, so the master's float for that account still adds up.

// Deposit into [target] by [actor] inside a transaction. Returns the target's new balance.
export async function depositTo(tx, actor, target, amount, note, { floatReset = false } = {}) {
  if (actor.role === 'agent') {
    // allowCredit: an unlimited agent may hand out money it does not hold yet (credit owed).
    await applyBalance(tx, actor.id, -amount, 'transfer_out', { allowCredit: true, counterpartyId: target.id, createdBy: actor.id, note, floatReset });
    return applyBalance(tx, target.id, amount, 'transfer_in', { counterpartyId: actor.id, createdBy: actor.id, note, floatReset });
  }
  if (actor.role === 'master') {
    return applyBalance(tx, target.id, amount, 'transfer_in', { counterpartyId: actor.id, createdBy: actor.id, note, floatReset });
  }
  return applyBalance(tx, target.id, amount, 'deposit', { counterpartyId: actor.id, createdBy: actor.id, note, floatReset });
}

// Withdraw from [target] by [actor]. An agent pulls it back into its own balance. A master takes it
// off the target and does not keep it. The admin takes it out of the system. Never below zero.
// Returns the target's new balance.
export async function withdrawFrom(tx, actor, target, amount, note, { floatReset = false } = {}) {
  if (actor.role === 'agent') {
    const after = await applyBalance(tx, target.id, -amount, 'transfer_out', { counterpartyId: actor.id, createdBy: actor.id, note, floatReset });
    await applyBalance(tx, actor.id, amount, 'transfer_in', { counterpartyId: target.id, createdBy: actor.id, note, floatReset });
    return after;
  }
  if (actor.role === 'master') {
    return applyBalance(tx, target.id, -amount, 'transfer_out', { counterpartyId: actor.id, createdBy: actor.id, note, floatReset });
  }
  return applyBalance(tx, target.id, -amount, 'withdraw', { counterpartyId: actor.id, createdBy: actor.id, note, floatReset });
}
