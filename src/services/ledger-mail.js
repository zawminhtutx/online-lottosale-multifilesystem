import nodemailer from 'nodemailer';
import { all, db } from '../db.js';
import { config } from '../config.js';
import { getMasterSettings } from '../routes/master-settings.js';
import { ledgerTimestamp, numberData, buildLedgerText } from './ledger-format.js';

// After a master's term reaches its close time, email the 00-99 and 000-999 ledger once to the
// recipient addresses entered by that master.  Account email addresses are never recipients.
// Per-master SMTP settings take priority; falls back to global .env SMTP config.

let warned = false;

function transport(masterSmtp = {}) {
  const host = masterSmtp.smtp_host || config.smtp.host;
  const from = masterSmtp.smtp_from || config.smtp.from;
  if (!host || !from) {
    if (!warned) {
      console.warn('ledger mail: set SMTP_HOST and SMTP_FROM (or per-master smtp settings) to send close-time ledgers');
      warned = true;
    }
    return null;
  }
  const port = Number(masterSmtp.smtp_port || config.smtp.port || 587);
  const user = masterSmtp.smtp_user || config.smtp.user;
  const pass = masterSmtp.smtp_pass || config.smtp.pass;
  return nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: user ? { user, pass } : undefined,
  });
}

async function recipients(client, masterId) {
  const master = await all(client,
    `SELECT ledger_recipients FROM users WHERE id = ? AND role = 'master' AND status = 'active'`, [masterId]);
  const value = String(master[0]?.ledger_recipients ?? '');
  return [...new Set(value.split(/[;,\r\n]+/).map((email) => email.trim().toLowerCase()).filter(Boolean))]
    .map((email) => ({ email }));
}

export async function mailClosedLedgers(client = db) {
  const due = await all(
    client,
    `SELECT t.id, t.description, t.close_at, f.name AS folder_name, f.master_id
     FROM terms t JOIN term_folders f ON f.id = t.folder_id
     WHERE t.ledger_mailed_at IS NULL
       AND t.close_at IS NOT NULL
       AND t.status NOT IN ('draft', 'cancelled')
       AND f.master_id IS NOT NULL`
  );
  const now = Date.now();
  let sent = 0;
  for (const term of due) {
    if (Number.isNaN(Date.parse(term.close_at)) || Date.parse(term.close_at) > now) continue;
    const masterSmtp = await getMasterSettings(term.master_id);
    if (masterSmtp.email_auto_send !== true) continue;
    const people = await recipients(client, term.master_id);
    const tx = transport(masterSmtp);
    if (!tx) continue;
    const smtpFrom = masterSmtp.smtp_from || config.smtp.from;

    const ts = ledgerTimestamp();
    const { nums: nums2d, breakLimit: break2d } = await numberData(client, term.id, 0, 2);
    const { nums: nums3d, breakLimit: break3d } = await numberData(client, term.id, 1, 3);
    const text2d = buildLedgerText(nums2d, { description: term.description, breakLimit: break2d, timestamp: ts });
    const text3d = buildLedgerText(nums3d, { description: term.description, breakLimit: break3d, timestamp: ts });
    const body = `${text2d}\n\n${text3d}`;

    let ok = true;
    for (const person of people) {
      try {
        await tx.sendMail({
          from: smtpFrom,
          to: person.email,
          subject: `Ledger ${term.description} (00-99, 000-999)`,
          text: body,
        });
      } catch (err) {
        console.error(`ledger mail term ${term.id} to ${person.email}:`, err.message);
        ok = false;
      }
    }
    // Mark as attempted regardless — prevents infinite retry on persistent errors.
    await client.execute({
      sql: `UPDATE terms SET ledger_mailed_at = datetime('now') WHERE id = ? AND ledger_mailed_at IS NULL`,
      args: [term.id],
    });
    if (ok) sent += 1;
  }
  return sent;
}

export function startLedgerMail(ms = 30_000) {
  const run = () => mailClosedLedgers().catch((e) => console.error('ledger mail:', e.message));
  run();
  setInterval(run, ms).unref();
}
