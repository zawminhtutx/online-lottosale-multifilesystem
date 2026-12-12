import { all, db } from '../db.js';
import { randomUUID } from 'node:crypto';
import { getMasterSettings } from '../routes/master-settings.js';
import { masterTelegramCredentials } from './master-telegram.js';
import { closeDueTerms } from './auto-open.js';
import { ledgerTimestamp, numberData, buildLedgerText } from './ledger-format.js';

// After close, send the ledger using only the owning master's bot and configured group.

const TELEGRAM_MAX = 4000;

async function sendTelegramRaw(token, chatId, text) {
  const url = `https://api.telegram.org/bot${token}/sendMessage`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML' }),
  });
  if (!res.ok) {
    throw new Error(`Telegram API returned HTTP ${res.status}`);
  }
}

// Split long text into chunks ≤ TELEGRAM_MAX chars, breaking on newlines.
function chunkText(text) {
  const chunks = [];
  const lines = text.split('\n');
  let current = '';
  for (const line of lines) {
    const next = current ? `${current}\n${line}` : line;
    if (next.length > TELEGRAM_MAX) {
      if (current) chunks.push(current);
      current = line.length > TELEGRAM_MAX ? line.slice(0, TELEGRAM_MAX) : line;
    } else {
      current = next;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

// Escape master-supplied names before wrapping the ledger in Telegram's monospaced pre block.
async function sendLedger(token, chatId, text, send = sendTelegramRaw) {
  const chunks = chunkText(text);
  for (let i = 0; i < chunks.length; i++) {
    const page = chunks.length > 1 ? `\n\nPage-${i + 1}` : `\n\nPage-1`;
    const safeText = chunks[i].replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    await send(token, chatId, `<pre>${safeText}${page}</pre>`);
  }
}

export async function telegramClosedLedgers(client = db, { send = sendTelegramRaw } = {}) {
  await closeDueTerms(client);
  const due = await all(
    client,
    `SELECT t.id, t.description, t.game, t.close_at, f.name AS folder_name, f.master_id
     FROM terms t JOIN term_folders f ON f.id = t.folder_id JOIN users u ON u.id=f.master_id
     WHERE t.ledger_telegram_at IS NULL
       AND t.close_at IS NOT NULL
       AND t.status IN ('closed', 'drawn', 'settled')
       AND u.role='master' AND u.status='active'`
  );
  const now = Date.now();
  let sent = 0;
  for (const term of due) {
    if (Number.isNaN(Date.parse(term.close_at)) || Date.parse(term.close_at) > now) continue;
    const masterSettings = await getMasterSettings(term.master_id, client);
    if (masterSettings.telegram_auto_send !== true) continue;
    let credentials;
    try { credentials = await masterTelegramCredentials(client, term.master_id); }
    catch { console.error(`ledger telegram term ${term.id}: bot configuration could not be decrypted`); continue; }
    if (!credentials) continue;
    if (Date.parse(term.close_at) < credentials.effectiveFromMs) continue;

    const ts = ledgerTimestamp(new Date(), { timeZone: 'Asia/Yangon' });
    const companyName = masterSettings.company_name || '';
    const opts = { description: term.description, timestamp: ts, companyName };

    const send2d = term.game === '2D' || term.game === '2D3D';
    const send3d = term.game === '3D' || term.game === '2D3D';
    const { nums: nums2d, breakLimit: break2d } = send2d ? await numberData(client, term.id, 0, 2) : {};
    const { nums: nums3d, breakLimit: break3d } = send3d ? await numberData(client, term.id, 1, 3) : {};
    const text2d = send2d ? buildLedgerText(nums2d, { ...opts, breakLimit: break2d }) : null;
    const text3d = send3d ? buildLedgerText(nums3d, { ...opts, breakLimit: break3d }) : null;

    let ok = true;
    try {
      if (text2d) await sendLedger(credentials.token, credentials.groupId, text2d, send);
      if (text3d) await sendLedger(credentials.token, credentials.groupId, text3d, send);
    } catch (err) {
      console.error(`ledger telegram term ${term.id}: sending failed`);
      ok = false;
    }
    // Failures remain pending, so correcting bot/group permissions allows the worker to retry.
    if (!ok) continue;
    await client.execute({
      sql: `UPDATE terms SET ledger_telegram_at = datetime('now') WHERE id = ? AND ledger_telegram_at IS NULL`,
      args: [term.id],
    });
    if (ok) sent += 1;
  }
  return sent;
}

export async function telegramSettlementNotifications(client = db, { send = sendTelegramRaw } = {}) {
  const pending = await all(client, "SELECT key,value FROM settings WHERE key GLOB 'telegram_result_pending:*' ORDER BY key");
  let sent = 0;
  for (const row of pending) {
    let claimedValue;
    try {
      const event = JSON.parse(row.value);
      if (Number(event.leaseUntilMs ?? 0) > Date.now()) continue;
      const claim = { ...event, leaseId: randomUUID(), leaseUntilMs: Date.now() + 120000 };
      claimedValue = JSON.stringify(claim);
      const acquired = await client.execute({ sql: 'UPDATE settings SET value=? WHERE key=? AND value=?',
        args: [claimedValue, row.key, row.value] });
      if (!acquired.rowsAffected) { claimedValue = null; continue; }
      if (!(await all(client, "SELECT id FROM users WHERE id=? AND role='master' AND status='active'", [event.masterId])).length) continue;
      const credentials = await masterTelegramCredentials(client, event.masterId);
      if (!credentials) throw new Error('Missing bot');
      const lines = [event.description || event.game];
      if (event.result) {
        lines.push('ပေါက်ဂဏန်း');
        for (const result of event.result) lines.push(`${result.label || `အကွက် ${result.slot}`}: ${result.value}`);
      }
      if (event.summary) {
        const s = event.summary;
        lines.push(`အရောင်း  ${s.gross}`, `ကော်  -${s.commission}`, `လျော်  -${s.payout}`, '----------------', `Total  ${s.total}`);
      }
      await sendLedger(credentials.token, credentials.groupId, lines.join('\n'), send);
      await client.execute({ sql: 'UPDATE settings SET key=?,value=?,updated_at=datetime(\'now\') WHERE key=? AND value=?',
        args: [row.key.replace('telegram_result_pending:', 'telegram_result_sent:'), row.value, row.key, claimedValue] });
      claimedValue = null;
      sent++;
    } catch {
      if (claimedValue) await client.execute({ sql: 'UPDATE settings SET value=? WHERE key=? AND value=?', args: [row.value, row.key, claimedValue] });
      console.error('ledger telegram: settlement notification failed');
    }
  }
  return sent;
}

let running = false;
export async function runLedgerTelegram() {
  if (running) return;
  running = true;
  try { await telegramSettlementNotifications(); await telegramClosedLedgers(); }
  catch { console.error('ledger telegram: worker failed'); }
  finally { running = false; }
}

export function startLedgerTelegram(ms = 30_000) {
  void runLedgerTelegram();
  setInterval(runLedgerTelegram, ms).unref();
}
