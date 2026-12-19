// Copies a whole database (schema + every row) from one libsql URL to another — made for the
// one-time move off Turso onto a local file on the Render disk, and reusable in reverse as a
// restore. The destination must be empty (it refuses to overwrite existing tables).
//
// Usage:
//   node scripts/clone-db.mjs <source-url> <dest-url> [source-auth-token]
// Example (on the Render shell, disk mounted at /var/data):
//   node scripts/clone-db.mjs "$TURSO_DATABASE_URL" file:/var/data/lotto.db "$TURSO_AUTH_TOKEN"
import { createClient } from '@libsql/client';

const [sourceUrl, destUrl, sourceToken] = process.argv.slice(2);
if (!sourceUrl || !destUrl) {
  console.error('Usage: node scripts/clone-db.mjs <source-url> <dest-url> [source-auth-token]');
  process.exit(1);
}

const source = createClient({ url: sourceUrl, authToken: sourceToken || undefined });
const dest = createClient({ url: destUrl });

const toObjects = (rs) => rs.rows.map((row) => Object.fromEntries(rs.columns.map((c, i) => [c, row[i]])));

// Tables first, then indexes / views / triggers, exactly as the source has them.
const schema = toObjects(await source.execute(
  "SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 WHEN 'view' THEN 2 ELSE 3 END, name"
));
const tables = schema.filter((s) => s.type === 'table').map((s) => s.name);
if (!tables.length) {
  console.error('Source has no tables — wrong URL?');
  process.exit(1);
}

const existing = toObjects(await dest.execute(
  "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
));
if (existing.length) {
  console.error(`Destination already has tables (${existing.map((t) => t.name).join(', ')}) — refusing to overwrite.`);
  process.exit(1);
}

// FKs off while rows arrive in plain name order instead of dependency order.
await dest.execute('PRAGMA foreign_keys = OFF');
for (const s of schema) await dest.execute(s.sql);

let totalRows = 0;
for (const table of tables) {
  const rows = toObjects(await source.execute(`SELECT * FROM "${table}"`));
  if (!rows.length) { console.log(`${table}: 0`); continue; }
  const columns = Object.keys(rows[0]);
  const quoted = columns.map((c) => `"${c}"`).join(', ');
  // SQLite allows 999 bound variables per statement; stay under it per chunk.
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

// The copied rows already put sqlite_sequence at each table's max id; raise it to the source's
// counter where that is higher (rows deleted at the top), so no old id is ever given out again.
try {
  const seq = toObjects(await source.execute('SELECT name, seq FROM sqlite_sequence'));
  for (const { name, seq: n } of seq) {
    const r = await dest.execute({ sql: 'UPDATE sqlite_sequence SET seq = ? WHERE name = ? AND seq < ?', args: [n, name, n] });
    if (!r.rowsAffected) {
      const there = toObjects(await dest.execute({ sql: 'SELECT 1 x FROM sqlite_sequence WHERE name = ?', args: [name] }));
      if (!there.length) await dest.execute({ sql: 'INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)', args: [name, n] });
    }
  }
} catch { /* source has no AUTOINCREMENT tables */ }

console.log(`done: ${tables.length} tables, ${totalRows} rows -> ${destUrl}`);
