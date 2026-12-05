import { one } from '../db.js';
import { badRequest } from '../errors.js';

// Called only inside a write transaction; replayed request IDs cannot move funds twice.
export async function moveShanHouseFunds(tx, { requestId, type, amount, actorId = null, turnId = null, note = null }) {
  const directions = { deposit: 1, withdraw: -1, bankroll_hold: -1, bankroll_return: 1, fee: 1 };
  if (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{16,100}$/.test(requestId) ||
      !Object.hasOwn(directions, type) || !Number.isSafeInteger(amount) || amount <= 0 ||
      (actorId !== null && (!Number.isSafeInteger(actorId) || actorId < 1)) ||
      (turnId !== null && (!Number.isSafeInteger(turnId) || turnId < 1))) throw badRequest('Invalid house wallet transaction');
  const delta = amount * directions[type];
  const prior = await one(tx, `SELECT id, type, amount, balance_after, actor_id, turn_id, note FROM shan_house_transactions WHERE request_id = ?`, [requestId]);
  if (prior) {
    if (prior.type !== type || prior.amount !== delta || prior.actor_id !== actorId || prior.turn_id !== turnId || prior.note !== note) throw badRequest('Request ID already used');
    return { id: prior.id, balance: prior.balance_after, replay: true };
  }
  const wallet = await one(tx, `UPDATE shan_house_wallet SET balance = balance + ? WHERE id = 1
    AND balance + ? >= 0 AND balance + ? <= 9007199254740991 RETURNING balance`, [delta, delta, delta]);
  if (!wallet) throw badRequest('Insufficient house balance or balance limit exceeded');
  const row = await one(tx, `INSERT INTO shan_house_transactions(request_id, type, amount, balance_after, actor_id, turn_id, note)
    VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`, [requestId, type, delta, wallet.balance, actorId, turnId, note]);
  return { id: row.id, balance: wallet.balance, replay: false };
}

// Databases still on the older schema continue their existing accounting until
// migration 032 is applied. A positive fee is recorded in the same transaction.
export async function creditShanHouseFee(tx, { amount, requestId, turnId, note }) {
  if (!amount) return null;
  if (!await one(tx, "SELECT key FROM settings WHERE key = 'shan_house_ledger_enabled' AND value = '1'")) return null;
  return moveShanHouseFunds(tx, { requestId, type: 'fee', amount, turnId, note });
}
