// Loads a backup written by src/services/db-backup.js or scripts/backup.mjs (plain .json or
// .json.gz) into an EMPTY database. Refuses a destination that already has tables, so a live
// database can never be wiped by accident — point it at a new file and swap afterwards.
//
// Usage:
//   node scripts/restore-db.mjs <backup-file> <dest-url>
// Example:
//   node scripts/restore-db.mjs /var/data/backups/2026-12-20T18-00-00-000Z.json.gz file:/var/data/restored.db
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createClient } from '@libsql/client';

const [backupFile, destUrl] = process.argv.slice(2);
if (!backupFile || !destUrl) {
  console.error('Usage: node scripts/restore-db.mjs <backup-file> <dest-url>');
  process.exit(1);
}

const raw = readFileSync(backupFile);
const dump = JSON.parse((backupFile.endsWith('.gz') ? gunzipSync(raw) : raw).toString('utf8'));
if (!dump.schema || !dump.tables) {
  console.error('Not a backup file: missing schema/tables');
  process.exit(1);
}

const dest = createClient({ url: destUrl });
const existing = (await dest.execute(
  "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
)).rows;
if (existing.length) {
  console.error('Destination already has tables — refusing to overwrite.');
  process.exit(1);
}

await dest.execute('PRAGMA foreign_keys = OFF');
for (const s of dump.schema) await dest.execute(s.sql);

let totalRows = 0;
for (const [table, rows] of Object.entries(dump.tables)) {
  if (!rows.length) { console.log(`${table}: 0`); continue; }
  const columns = Object.keys(rows[0]);
  const quoted = columns.map((c) => `"${c}"`).join(', ');
  const chunkSize = Math.max(1, Math.floor(800 / columns.length));
  for (let at = 0; at < rows.length; at += chunkSize) {
    const chunk = rows.slice(at, at + chunkSize);
    await dest.execute({
      sql: `INSERT INTO "${table}" (${quoted}) VALUES ${chunk.map(() => `(${columns.map(() => '?').join(',')})`).join(',')}`,
      args: chunk.flatMap((r) => columns.map((c) => r[c])),
    });
  }
  totalRows += rows.length;
  console.log(`${table}: ${rows.length}`);
}
await dest.execute('PRAGMA foreign_keys = ON');

for (const { name, seq } of dump.sequences ?? []) {
  const r = await dest.execute({ sql: 'UPDATE sqlite_sequence SET seq = ? WHERE name = ? AND seq < ?', args: [seq, name, seq] });
  if (!r.rowsAffected) {
    const there = (await dest.execute({ sql: 'SELECT 1 FROM sqlite_sequence WHERE name = ?', args: [name] })).rows;
    if (!there.length) await dest.execute({ sql: 'INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)', args: [name, seq] });
  }
}

console.log(`restored: ${Object.keys(dump.tables).length} tables, ${totalRows} rows (backup of ${dump.created_at}) -> ${destUrl}`);
