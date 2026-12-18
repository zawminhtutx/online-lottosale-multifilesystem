import { randomUUID } from 'node:crypto';
import { all, one } from '../db.js';
import { badRequest } from '../errors.js';
import { masterTelegramCredentials } from './master-telegram.js';

export function calculateTelegramSummary(gross, payout, percentHundredths) {
  if (![gross, payout, percentHundredths].every(Number.isSafeInteger) || gross < 0 || payout < 0 || percentHundredths < 0 || percentHundredths > 10000) throw badRequest('စာရင်းတန်ဖိုး မမှန်ပါ');
  const commission = Number((BigInt(gross) * BigInt(percentHundredths) + 5000n) / 10000n);
  return { gross, commission, payout, total: gross - commission - payout };
}

// Invoke after settlement writes, inside the SAME transaction. The payload is a snapshot, so a
// subsequent correction cannot silently change what a previous request intended to send.
export async function queueSettlementTelegram(tx, termId, options) {
  if (!options?.result && !options?.summary) return;
  const term = await one(tx, `SELECT t.description,t.game,f.master_id FROM terms t JOIN term_folders f ON f.id=t.folder_id WHERE t.id=?`, [termId]);
  let credentials = null;
  try { if (term?.master_id) credentials = await masterTelegramCredentials(tx, Number(term.master_id)); } catch { /* require reconfiguration */ }
  if (!credentials) throw badRequest('အပါတ်စဉ်ပိုင်ရှင်၏ Telegram bot နှင့် group ကို အရင်သတ်မှတ်ပါ');
  const results = await all(tx, 'SELECT slot,label,value FROM term_results WHERE term_id=? ORDER BY slot', [termId]);
  // Sale slips only: a Buy slip's gross and win are negative (the house's lay-off, settled with the
  // dealer), and they are not part of the master's sales or payout figures.
  const totals = await one(tx, `SELECT COALESCE(SUM(gross_amount),0) AS gross,COALESCE(SUM(win_amount),0) AS payout
    FROM tickets WHERE term_id=? AND kind='sale' AND status IN ('won','lost')`, [termId]);
  const summary = options.summary ? calculateTelegramSummary(Number(totals.gross), Number(totals.payout), options.discountHundredths) : null;
  const event = { termId, masterId: Number(term.master_id), description: term.description, game: term.game,
    result: options.result ? results : null, summary, percentHundredths: options.discountHundredths };
  await tx.execute({ sql: 'INSERT INTO settings(key,value) VALUES (?,?)', args: [`telegram_result_pending:${randomUUID()}`, JSON.stringify(event)] });
}
