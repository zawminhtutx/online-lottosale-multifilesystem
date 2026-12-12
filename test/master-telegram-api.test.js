import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { applyLateUserColumns } from './helpers/late-user-columns.js';

const directory = mkdtempSync(join(tmpdir(), 'master-telegram-api-'));
process.env.TURSO_DATABASE_URL = pathToFileURL(join(directory, 'test.db')).href;
delete process.env.TURSO_AUTH_TOKEN;
process.env.JWT_SECRET = 'isolated-test-only-key';
const { db } = await import('../src/db.js');
const { app } = await import('../src/app.js');
const { signToken } = await import('../src/auth.js');

test('Telegram settings stay private to their master and never return the token', async () => {
  let server;
  try {
    for (const file of ['../db/schema.sql', '../db/seed.sql']) await db.executeMultiple(readFileSync(new URL(file, import.meta.url), 'utf8'));
    await applyLateUserColumns(db);
    await db.execute('ALTER TABLE users ADD COLUMN dealer INTEGER NOT NULL DEFAULT 0');
    const make = async (username, role, parentId = null) => (await db.execute({ sql: "INSERT INTO users(username,password_hash,role,name,parent_id) VALUES (?,'x',?,?,?) RETURNING id,role", args: [username, role, username, parentId] })).rows[0];
    const a = await make('master-a', 'master'), b = await make('master-b', 'master');
    const agent = await make('agent-a', 'agent', a.id);
    server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}/api`;
    const request = async (user, path, method = 'GET', body) => {
      const res = await fetch(base + path, { method, headers: { Authorization: `Bearer ${signToken(user)}`, 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: res.status, data: await res.json() };
    };
    const token = '123456:AAAAAAAAAAAAAAAAAAAAAAAAAA';
    const saved = await request(a, '/master-settings/telegram', 'PUT', { bot_token: token, group_id: '-100111' });
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.data, { configured: true, group_id: '-100111' });
    assert.equal(JSON.stringify(await request(a, '/master-settings/telegram')).includes(token), false);
    assert.deepEqual((await request(b, '/master-settings/telegram')).data, { configured: false, group_id: '' });
    assert.equal((await request(agent, '/master-settings/telegram')).status, 403);
    assert.equal(JSON.stringify(await request(agent, '/auth/me')).includes(token), false);
    assert.equal((await request(a, '/master-settings/telegram', 'PUT', { group_id: '-100222' })).status, 200);
    assert.equal((await request(a, '/master-settings/telegram', 'DELETE')).status, 200);
    assert.equal((await request(a, '/master-settings/telegram')).data.configured, false);
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    db.close();
    try { rmSync(directory, { recursive: true, force: true }); } catch { /* Windows may hold the temporary DB */ }
  }
});
