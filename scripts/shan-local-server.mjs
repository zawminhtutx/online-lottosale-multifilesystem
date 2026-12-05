// Creates a new, isolated disposable database and starts the local-only test server.
// Usage: node scripts/shan-local-server.mjs <new-absolute-database-path> [port]
import { existsSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import bcrypt from 'bcryptjs';

const database = process.argv[2];
const port = Number(process.argv[3] ?? 32157);
if (!database || !isAbsolute(database) || existsSync(database) || !Number.isInteger(port) || port < 1024 || port > 65535) {
  throw new Error('Provide a new absolute database path and a valid port; existing databases are never used.');
}
process.env.TURSO_DATABASE_URL = pathToFileURL(database).href;
process.env.TURSO_AUTH_TOKEN = '';
process.env.JWT_SECRET = 'shan-isolated-local-testing-only';
process.env.SHAN_LOCAL_GAME = '1';
process.env.NODE_ENV = 'development';
process.env.PORT = String(port);
process.env.SMTP_HOST = '';
process.env.SMTP_USER = '';
process.env.SMTP_PASS = '';
process.env.TELEGRAM_BOT_TOKEN = '';
await import('./migrate.mjs');
const { db, withTransaction, one } = await import('../src/db.js');
const password = await bcrypt.hash('localtest123', 10);
for (const [username, role] of [['localadmin', 'admin'], ['localmaster', 'master'], ['localagent', 'agent'], ['localplayer1', 'user'], ['localplayer2', 'user']]) {
  await db.execute({ sql: 'INSERT INTO users(username, password_hash, role, name, balance) VALUES (?, ?, ?, ?, ?)',
    args: [username, password, role, username, role === 'admin' ? 0 : 10000000] });
}
const { moveShanHouseFunds } = await import('../src/services/shan-house-wallet.js');
const admin = await one(db, "SELECT id FROM users WHERE username = 'localadmin'");
await withTransaction((tx) => moveShanHouseFunds(tx, { requestId: 'local_house_seed_000001', type: 'deposit', amount: 100000,
  actorId: admin.id, note: 'Disposable local test funds' }));
console.log(`Isolated local Shan test server: http://127.0.0.1:${port}`);
console.log('Test users: localadmin, localmaster, localagent, localplayer1, localplayer2; password: localtest123');
console.log('House wallet: 100000 in virtual test funds');
await import('../src/server.js');
