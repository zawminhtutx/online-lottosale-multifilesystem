import { gzipSync } from 'node:zlib';
import { mkdirSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { all, db } from '../db.js';
import { config } from '../config.js';

// Daily database backup, run inside the server because on Render only this process can reach
// the service's own disk (a separate cron job service cannot mount it). Every table is dumped
// to one gzipped JSON file — the same shape scripts/backup.mjs writes and scripts/restore-db.mjs
// loads — kept on disk for `keep` days and, when TELEGRAM_BACKUP_CHAT_ID is set, also sent to
// that chat through the TELEGRAM_BOT_TOKEN bot, so losing the whole disk still leaves backups.

const KEEP = Number(process.env.BACKUP_KEEP || 14);
// 18:00 UTC = 00:30 in Yangon — after the evening terms settle, before the next day opens.
const HOUR_UTC = Number(process.env.BACKUP_HOUR_UTC || 18);

// Backups live next to a file-backed database (the Render disk), or in ./backups otherwise.
export function backupDir() {
  if (process.env.BACKUP_DIR) return process.env.BACKUP_DIR;
  if (config.dbUrl.startsWith('file:')) {
    const path = config.dbUrl.startsWith('file://') ? fileURLToPath(config.dbUrl) : config.dbUrl.slice('file:'.length);
    return join(dirname(path), 'backups');
  }
  return 'backups';
}

export async function dumpDatabase(client = db) {
  const toObjects = (rs) => rs.rows.map((row) => Object.fromEntries(rs.columns.map((c, i) => [c, row[i]])));
  const schema = await all(client,
    "SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 WHEN 'view' THEN 2 ELSE 3 END, name");
  const tables = {};
  for (const { name } of schema.filter((s) => s.type === 'table')) {
    tables[name] = toObjects(await client.execute(`SELECT * FROM "${name}"`));
  }
  let sequences = [];
  try { sequences = await all(client, 'SELECT name, seq FROM sqlite_sequence'); } catch { /* no AUTOINCREMENT tables */ }
  return { created_at: new Date().toISOString(), schema, sequences, tables };
}

async function sendToTelegram(filename, bytes) {
  const token = config.telegram.botToken;
  const chatId = process.env.TELEGRAM_BACKUP_CHAT_ID || '';
  if (!token || !chatId) return;
  const form = new FormData();
  form.append('chat_id', chatId);
  form.append('document', new Blob([bytes], { type: 'application/gzip' }), filename);
  const res = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, { method: 'POST', body: form });
  if (!res.ok) throw new Error(`Telegram sendDocument returned HTTP ${res.status}`);
}

function prune(dir) {
  const old = readdirSync(dir).filter((f) => f.endsWith('.json.gz')).sort().slice(0, -KEEP);
  for (const f of old) unlinkSync(join(dir, f));
}

export async function runDbBackup({ send = sendToTelegram } = {}) {
  const dump = await dumpDatabase();
  const bytes = gzipSync(JSON.stringify(dump));
  const filename = `${dump.created_at.replace(/[:.]/g, '-')}.json.gz`;
  const dir = backupDir();
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, filename), bytes);
  prune(dir);
  // The disk copy is already written; an unreachable Telegram only loses the offsite copy.
  try { await send(filename, bytes); } catch { console.error('db backup: telegram send failed'); }
  console.log(`db backup written: ${join(dir, filename)} (${bytes.length} bytes)`);
  return filename;
}

// Once a day after HOUR_UTC. The last run's date is kept in the settings table, so a restart
// (Render deploys restart the process) neither repeats today's backup nor skips a missed one.
let running = false;
async function tick() {
  if (running) return;
  running = true;
  try {
    const now = new Date();
    if (now.getUTCHours() >= HOUR_UTC) {
      const today = now.toISOString().slice(0, 10);
      const marked = await db.execute({
        sql: `INSERT INTO settings (key, value) VALUES ('last_db_backup_date', ?)
              ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')
              WHERE value <> excluded.value`,
        args: [today],
      });
      if (marked.rowsAffected) await runDbBackup();
    }
  } catch {
    console.error('db backup: worker failed');
  } finally {
    running = false;
  }
}

export function startDbBackup(ms = 10 * 60_000) {
  void tick();
  setInterval(tick, ms).unref();
}
