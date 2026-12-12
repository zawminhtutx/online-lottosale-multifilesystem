import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { applyLateUserColumns } from './helpers/late-user-columns.js';

const directory = mkdtempSync(join(tmpdir(), 'telegram-result-api-'));
process.env.TURSO_DATABASE_URL = pathToFileURL(join(directory, 'test.db')).href;
delete process.env.TURSO_AUTH_TOKEN;
process.env.JWT_SECRET = 'test-only-result-key';
const { db } = await import('../src/db.js');
const { app } = await import('../src/app.js');
const { signToken } = await import('../src/auth.js');

test('result API settles and queues the selected Telegram result and summary', async () => {
  let server;
  const nativeFetch = globalThis.fetch, sent = [];
  try {
    for (const file of ['../db/schema.sql', '../db/seed.sql', '../db/migrations/029_ledger_telegram.sql']) await db.executeMultiple(readFileSync(new URL(file, import.meta.url), 'utf8'));
    await applyLateUserColumns(db);
    await db.execute('ALTER TABLE users ADD COLUMN dealer INTEGER NOT NULL DEFAULT 0');
    await db.executeMultiple(`INSERT INTO users(id,username,password_hash,role,name) VALUES (10,'master-test','x','master','M'),(11,'user-test','x','user','U');
      INSERT INTO term_folders(id,name,master_id) VALUES (1,'book',10);
      INSERT INTO terms(id,description,game,unit_price,status,folder_id,close_at) VALUES (1,'Example','2D',25,'closed',1,'2020-01-01T00:00:00Z');
      INSERT INTO tickets(id,term_id,slip_no,user_id,gross_amount,net_amount,created_by) VALUES (1,1,'1',11,9520000,9520000,10);
      INSERT INTO ticket_items(ticket_id,term_id,bet_type_id,number,units,amount,multiplier) VALUES (1,1,0,'17',8000,200000,1);`);
    globalThis.fetch = async (url, options) => {
      if (String(url).startsWith('https://api.telegram.org/')) { sent.push(JSON.parse(options.body)); return new Response('{}', { status: 200 }); }
      return nativeFetch(url, options);
    };
    server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const root = `http://127.0.0.1:${server.address().port}/api`;
    const headers = { Authorization: `Bearer ${signToken({ id: 10, role: 'master' })}`, 'Content-Type': 'application/json' };
    const config = await nativeFetch(`${root}/master-settings/telegram`, { method: 'PUT', headers,
      body: JSON.stringify({ bot_token: '123456:AAAAAAAAAAAAAAAAAAAAAAAAAA', group_id: '-100111' }) });
    assert.equal(config.status, 200);
    const result = await nativeFetch(`${root}/terms/1/results?telegram_result=1&telegram_summary=1&telegram_discount=15`,
      { method: 'PUT', headers, body: JSON.stringify([{ slot: 2, label: '2D', value: '17' }]) });
    assert.equal(result.status, 200, await result.text());
    for (let i = 0; i < 50 && !sent.length; i++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(sent.length, 1);
    assert.equal(sent[0].chat_id, '-100111');
    assert.match(sent[0].text, /2D: 17/);
    assert.match(sent[0].text, /Total  7892000/);
  } finally {
    globalThis.fetch = nativeFetch;
    if (server) await new Promise(resolve => server.close(resolve));
    db.close();
    try { rmSync(directory, { recursive: true, force: true }); } catch { /* Windows may hold temporary DB */ }
  }
});
