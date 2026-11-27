import { all, db } from '../db.js';
import { config } from '../config.js';

// After a master's term reaches its close time, send the 00-99 and 000-999 ledger once to the
// Telegram chat IDs entered by that master (integers, possibly negative for groups).

let warned = false;

function isChatId(value) {
  return /^-?\d+$/.test(value.trim());
}

const TELEGRAM_MAX = 4000;

async function sendTelegramRaw(chatId, text) {
  const token = config.telegram.botToken;
  const url = `https://api.telegram.org/bot${token}/sendMessage`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML' }),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Telegram API ${res.status}: ${body}`);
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

async function sendTelegram(chatId, text) {
  for (const chunk of chunkText(text)) {
    await sendTelegramRaw(chatId, chunk);
  }
}

async function numberLines(client, termId, betTypeId, digits) {
  const rows = await all(
    client,
    `SELECT ti.number, SUM(ti.units) AS units
     FROM ticket_items ti JOIN tickets t ON t.id = ti.ticket_id
     WHERE ti.term_id = ? AND ti.bet_type_id = ? AND t.status <> 'cancelled'
     GROUP BY ti.number`,
    [termId, betTypeId]
  );
  const units = new Map(rows.map((r) => [String(r.number).padStart(digits, '0'), Number(r.units) || 0]));
  const lines = [];
  const max = 10 ** digits;
  for (let i = 0; i < max; i += 1) {
    const num = String(i).padStart(digits, '0');
    lines.push(`${num}  ${units.get(num) ?? 0}`);
  }
  return lines.join('\n');
}

async function telegramChatIds(client, masterId) {
  const master = await all(client,
    `SELECT ledger_recipients FROM users WHERE id = ? AND role = 'master' AND status = 'active'`, [masterId]);
  const value = String(master[0]?.ledger_recipients ?? '');
  return [...new Set(
    value.split(/[;,\r\n]+/).map((v) => v.trim()).filter(isChatId)
  )];
}

export async function telegramClosedLedgers(client = db) {
  if (!config.telegram.botToken) {
    if (!warned) {
      console.warn('ledger telegram: set TELEGRAM_BOT_TOKEN to send close-time ledgers via Telegram');
      warned = true;
    }
    return 0;
  }
  const due = await all(
    client,
    `SELECT t.id, t.description, t.close_at, f.name AS folder_name, f.master_id
     FROM terms t JOIN term_folders f ON f.id = t.folder_id
     WHERE t.ledger_telegram_at IS NULL
       AND t.close_at IS NOT NULL
       AND t.status NOT IN ('draft', 'cancelled')
       AND f.master_id IS NOT NULL`
  );
  const now = Date.now();
  let sent = 0;
  for (const term of due) {
    if (Number.isNaN(Date.parse(term.close_at)) || Date.parse(term.close_at) > now) continue;
    const chatIds = await telegramChatIds(client, term.master_id);
    if (chatIds.length === 0) continue;
    const twoDigit = await numberLines(client, term.id, 0, 2);
    const threeDigit = await numberLines(client, term.id, 1, 3);
    const header = `<b>ဖိုင်: ${term.folder_name}</b>\nအပါတ်စဉ်: ${term.description}`;
    const msg2d = `<b>00-99</b>\n<pre>${twoDigit}</pre>`;
    const msg3d = `<b>000-999</b>\n<pre>${threeDigit}</pre>`;
    try {
      for (const chatId of chatIds) {
        await sendTelegram(chatId, header);
        await sendTelegram(chatId, msg2d);
        await sendTelegram(chatId, msg3d);
      }
      await client.execute({
        sql: `UPDATE terms SET ledger_telegram_at = datetime('now') WHERE id = ? AND ledger_telegram_at IS NULL`,
        args: [term.id],
      });
      sent += 1;
    } catch (err) {
      console.error(`ledger telegram term ${term.id}:`, err.message);
    }
  }
  return sent;
}

export function startLedgerTelegram(ms = 30_000) {
  const run = () => telegramClosedLedgers().catch((e) => console.error('ledger telegram:', e.message));
  run();
  setInterval(run, ms).unref();
}
