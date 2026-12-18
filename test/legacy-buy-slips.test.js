// Lay-offs entered before migration 055 were paid for outside the system.  The migration makes them
// B slips, and from then on nothing done to one may move a wallet; a Buy slip written since still
// moves the dealer's as before.  Built through the real migrations, from term_purchases rows.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'legacy-buy-'));
process.env.TURSO_DATABASE_URL = pathToFileURL(join(dir, 'test.db')).href;
delete process.env.TURSO_AUTH_TOKEN;
process.env.JWT_SECRET = 'legacy-buy-secret';
const { db } = await import('../src/db.js');
const { app } = await import('../src/app.js');
const { signToken } = await import('../src/auth.js');

let server, base, admin, master, dealerId, folderId;
const terms = {};
const one = async (sql, args = []) => (await db.execute({ sql, args })).rows[0];
const call = async (method, path, token, body) => {
  const r = await fetch(base + path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, body: await r.json() };
};
const ok = (r) => { assert.ok(r.status < 300, JSON.stringify(r.body)); return r.body; };
const exportToken = async (query = '') => {
  const r = await fetch(`${base}/api/sales-data/export.xlsx${query}`, { headers: { authorization: `Bearer ${admin}` } });
  await r.arrayBuffer();
  return r.headers.get('x-export-token');
};
// The wallet, and the rule every wallet keeps: the balance is the sum of its own history.
const balance = async () => {
  const row = await one('SELECT balance, (SELECT COALESCE(SUM(amount), 0) FROM wallet_transactions WHERE user_id = users.id) AS total FROM users WHERE id = ?', [dealerId]);
  assert.equal(Number(row.balance), Number(row.total));
  return Number(row.balance);
};
const legacy = (term) => one("SELECT * FROM tickets WHERE term_id = ? AND kind = 'purchase' ORDER BY id LIMIT 1", [term]);
// The admin's own file, except the one a master deletes: each works in its own.
const buy = async (term, units) => ok(await call('POST', `/api/terms/${term}/purchases`, term === terms.folder ? master : admin, { dealer_id: dealerId, items: [{ bet_type_id: 0, number: '12', units: -units }] }));

before(async () => {
  for (const path of ['../db/schema.sql', '../db/seed.sql']) await db.executeMultiple(readFileSync(new URL(path, import.meta.url), 'utf8'));
  const from = Number((await one("SELECT value FROM settings WHERE key = 'schema_version'")).value);
  const files = readdirSync(new URL('../db/migrations/', import.meta.url)).filter((f) => /^\d{3}_.+\.sql$/.test(f) && Number(f.slice(0, 3)) > from).sort();
  const migrate = async (list) => { for (const f of list) await db.executeMultiple(readFileSync(new URL(`../db/migrations/${f}`, import.meta.url), 'utf8')); };
  await migrate(files.filter((f) => f < '055'));
  const user = (name, role, parent, unlimited = 0) => one("INSERT INTO users(username, password_hash, role, name, parent_id, unlimited) VALUES (?, 'x', ?, ?, ?, ?) RETURNING id, role", [name, role, name, parent, unlimited]);
  const a = await user('lg_admin', 'admin', null);
  const m = await user('lg_master', 'master', a.id);
  dealerId = Number((await user('lg_dealer', 'user', m.id, 1)).id);
  [admin, master] = [signToken(a), signToken(m)];
  folderId = Number((await one("INSERT INTO term_folders(name, master_id) VALUES ('Old', ?) RETURNING id", [m.id])).id);
  const wipeFolder = Number((await one("INSERT INTO term_folders(name, master_id) VALUES ('Wipe', NULL) RETURNING id", [])).id);
  for (const name of ['result', 'cancel', 'edit', 'line', 'erase', 'folder', 'wipe']) {
    terms[name] = Number((await one("INSERT INTO terms(description, game, unit_price, status, folder_id) VALUES (?, '2D', 100, 'closed', ?) RETURNING id", [name, name === 'folder' ? folderId : wipeFolder])).id);
    await db.execute({ sql: "INSERT INTO term_purchases(term_id, bet_type_id, number, units, multiplier, created_by, dealer_id) VALUES (?, 0, '12', -10, 80, ?, ?)", args: [terms[name], a.id, dealerId] });
  }
  await migrate(files.filter((f) => f >= '055'));
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
});

test('a result, and its correction, charge only the Buy slip the wallet paid for', async () => {
  assert.equal(await balance(), 0);
  await buy(terms.result, 1);
  assert.equal(await balance(), 100);
  ok(await call('PUT', `/api/terms/${terms.result}/results`, admin, [{ slot: 2, value: '12' }]));
  assert.equal(await balance(), 100 - 8000);
  // The old slip is still a winner, and the report still shows what is due on both.
  const old = await legacy(terms.result);
  assert.deepEqual([old.status, Number(old.win_amount)], ['won', -80000]);
  assert.equal(ok(await call('GET', `/api/reports/summary?term_id=${terms.result}`, admin))[0].buy_collected, 88000);
  ok(await call('PUT', `/api/terms/${terms.result}/results`, admin, [{ slot: 2, value: '34' }]));
  assert.equal(await balance(), 100);
});

test('cancelling, editing or clearing an old lay-off leaves the wallet alone', async () => {
  const start = await balance();
  ok(await call('POST', `/api/tickets/${(await legacy(terms.cancel)).id}/cancel`, admin));
  const edited = await legacy(terms.edit);
  const item = await one('SELECT id FROM ticket_items WHERE ticket_id = ?', [edited.id]);
  ok(await call('PATCH', `/api/tickets/${edited.id}/items`, admin, { items: [{ id: Number(item.id), units: -4 }] }));
  assert.equal(Number((await legacy(terms.edit)).net_amount), -400);
  ok(await call('PATCH', `/api/tickets/${edited.id}/items`, admin, { items: [{ id: Number(item.id), units: 0 }] }));
  const line = await one("SELECT ti.id FROM ticket_items ti JOIN tickets t ON t.id = ti.ticket_id WHERE t.term_id = ? AND t.kind = 'purchase'", [terms.line]);
  ok(await call('DELETE', `/api/terms/${terms.line}/purchases/${line.id}`, admin));
  for (const name of ['cancel', 'edit', 'line']) assert.equal((await legacy(terms[name])).status, 'cancelled');
  assert.equal(await balance(), start);
});

// Each delete holds an old slip and a new one; only the new one's 500 comes back off the wallet, and
// it does so although the dealer already owes: an unlimited account is debited on credit.
for (const [label, name, erase] of [
  ['a term', 'erase', async () => call('DELETE', `/api/terms/${terms.erase}`, admin, { export_token: await exportToken(`?term_id=${terms.erase}`) })],
  ['a folder', 'folder', () => call('DELETE', `/api/term-folders/${folderId}`, master)],
  ['everything', 'wipe', async () => call('DELETE', '/api/sales-data', admin, { export_token: await exportToken(), confirm: 'DELETE' })],
]) {
  test(`deleting ${label} takes back only what the wallet paid`, async () => {
    await db.batch([
      { sql: "INSERT INTO wallet_transactions(user_id, type, amount, balance_after) SELECT id, 'adjust', -9000 - balance, -9000 FROM users WHERE id = ?", args: [dealerId] },
      { sql: 'UPDATE users SET balance = -9000 WHERE id = ?', args: [dealerId] },
    ], 'write');
    await buy(terms[name], 5);
    assert.equal(await balance(), -8500);
    ok(await erase());
    assert.equal(await legacy(terms[name]), undefined);
    assert.equal(await balance(), -9000);
  });
}
