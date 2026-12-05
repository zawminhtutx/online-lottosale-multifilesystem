import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const directory = mkdtempSync(join(tmpdir(), 'game-point-vouchers-'));
process.env.TURSO_DATABASE_URL = pathToFileURL(join(directory, 'vouchers.db')).href;
delete process.env.TURSO_AUTH_TOKEN;
process.env.JWT_SECRET = 'isolated-voucher-test';
process.env.NODE_ENV = 'development';
const { db, one } = await import('../src/db.js');
const { app } = await import('../src/app.js');
const { signToken } = await import('../src/auth.js');
const { normalizeVoucherCode, newVoucherCode } = await import('../src/services/game-point-vouchers.js');

let server, base, admin, buyer, buyerId, other;
const MIGRATIONS = ['030_shan_rooms.sql', '031_shan_game_state.sql', '032_shan_house_wallet.sql',
  '033_shan_presence.sql', '034_game_points.sql', '035_shan_minimum_points.sql', '036_game_point_vouchers.sql'];

before(async () => {
  for (const path of ['../db/schema.sql', '../db/seed.sql', ...MIGRATIONS.map((file) => `../db/migrations/${file}`)]) {
    await db.executeMultiple(readFileSync(new URL(path, import.meta.url), 'utf8'));
  }
  const account = async (username, role) =>
    signToken(await one(db, `INSERT INTO users(username, password_hash, role, name) VALUES (?, 'unused', ?, ?) RETURNING id, role`, [username, role, username]));
  admin = await account('voucher-admin', 'admin');
  buyer = await account('voucher-buyer', 'user');
  other = await account('voucher-other', 'user');
  buyerId = Number((await one(db, "SELECT id FROM users WHERE username = 'voucher-buyer'")).id);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server?.close(); db.close(); try { rmSync(directory, { recursive: true, force: true }); } catch {} });

async function request(method, path, token, body) {
  const response = await fetch(base + path, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const type = response.headers.get('content-type') ?? '';
  return { status: response.status, headers: response.headers, body: type.includes('json') ? await response.json() : await response.arrayBuffer() };
}
const points = async (userId) => Number((await one(db, 'SELECT balance FROM game_point_wallets WHERE user_id = ?', [userId]))?.balance ?? 0);

test('a code reads the same however it is typed, and nothing else passes', () => {
  const code = newVoucherCode();
  assert.match(code, /^GP-[2-9A-HJ-NP-TV-Z]{4}-[2-9A-HJ-NP-TV-Z]{4}-[2-9A-HJ-NP-TV-Z]{4}$/);
  assert.equal(normalizeVoucherCode(code.toLowerCase()), code);
  assert.equal(normalizeVoucherCode(code.replaceAll('-', '')), code);
  assert.equal(normalizeVoucherCode(` ${code.slice(3).toLowerCase()} `), code); // without the GP prefix
  assert.equal(normalizeVoucherCode('GP-0000-0000-0000'), null); // 0 and O are not in the alphabet
  assert.equal(normalizeVoucherCode('GP-ABCD-EFGH'), null);
  assert.equal(normalizeVoucherCode(''), null);
  assert.equal(normalizeVoucherCode(null), null);
});

test('the admin prints a run of cards, each with its own code and QR', async () => {
  const created = await request('POST', '/api/game-point-vouchers', admin,
    { points: 500, quantity: 3, price: 50000, batch: 'DEC-A', note: 'shop stock' });
  assert.equal(created.status, 201);
  assert.equal(created.body.vouchers.length, 3);
  const codes = created.body.vouchers.map((voucher) => voucher.code);
  assert.equal(new Set(codes).size, 3);
  for (const voucher of created.body.vouchers) {
    assert.equal(voucher.points, 500);
    assert.equal(voucher.price, 50000);
    assert.equal(voucher.batch, 'DEC-A');
    assert.equal(voucher.status, 'active');
    assert.equal(voucher.created_by_username, 'voucher-admin');
    assert.match(voucher.qr, /^data:image\/png;base64,[A-Za-z0-9+/=]+$/);
  }
  // The QR image can also be fetched on its own, for a print sheet or a share.
  const png = await request('GET', `/api/game-point-vouchers/${created.body.vouchers[0].id}/qr.png?size=200`, admin);
  assert.equal(png.status, 200);
  assert.equal(png.headers.get('content-type'), 'image/png');
  assert.ok(png.body.byteLength > 100);
  assert.equal((await request('GET', '/api/game-point-vouchers/999999/qr.png', admin)).status, 404);
  assert.equal((await request('POST', '/api/game-point-vouchers', admin, { points: 500, quantity: 201 })).status, 400);
  assert.equal((await request('POST', '/api/game-point-vouchers', admin, { points: 0, quantity: 1 })).status, 400);
});

test('only the admin prints and cancels cards', async () => {
  assert.equal((await request('POST', '/api/game-point-vouchers', buyer, { points: 100, quantity: 1 })).status, 403);
  assert.equal((await request('GET', '/api/game-point-vouchers', buyer)).status, 403);
  assert.equal((await request('POST', '/api/game-point-vouchers/1/void', buyer)).status, 403);
});

test('redeeming a card loads its points once', async () => {
  const created = await request('POST', '/api/game-point-vouchers', admin, { points: 1500, quantity: 1, batch: 'DEC-B' });
  const card = created.body.vouchers[0];
  const before = await points(buyerId);

  const redeemed = await request('POST', '/api/game-wallet/redeem', buyer, { code: card.code.toLowerCase(), request_id: 'voucher_redeem_request_01' });
  assert.equal(redeemed.status, 200, JSON.stringify(redeemed.body));
  assert.equal(redeemed.body.points, 1500);
  assert.equal(redeemed.body.code, card.code);
  assert.equal(redeemed.body.balance, before + 1500);
  assert.equal(await points(buyerId), before + 1500);

  // Same request id: the first answer again, never a second credit.
  const replay = await request('POST', '/api/game-wallet/redeem', buyer, { code: card.code, request_id: 'voucher_redeem_request_01' });
  assert.equal(replay.status, 200);
  assert.equal(replay.body.replay, true);
  assert.equal(await points(buyerId), before + 1500);

  // The card is spent, for its buyer and for anyone else holding the same code.
  const again = await request('POST', '/api/game-wallet/redeem', buyer, { code: card.code, request_id: 'voucher_redeem_request_02' });
  assert.equal(again.status, 400);
  assert.match(again.body.error, /already been used/i);
  const stranger = await request('POST', '/api/game-wallet/redeem', other, { code: card.code, request_id: 'voucher_redeem_request_03' });
  assert.equal(stranger.status, 400);
  assert.match(stranger.body.error, /already been used/i);

  const row = await one(db, 'SELECT status, redeemed_by FROM game_point_vouchers WHERE id = ?', [card.id]);
  assert.equal(row.status, 'redeemed');
  assert.equal(Number(row.redeemed_by), buyerId);
  const entry = await one(db, "SELECT type, delta, note FROM game_point_transactions WHERE user_id = ? AND request_id = 'voucher_redeem_request_01'", [buyerId]);
  assert.equal(entry.type, 'voucher');
  assert.equal(Number(entry.delta), 1500);
  assert.match(entry.note, new RegExp(card.code));
});

test('a cancelled, expired or unknown card pays nobody', async () => {
  const created = await request('POST', '/api/game-point-vouchers', admin, { points: 700, quantity: 2, batch: 'DEC-C' });
  const [spoiled, expired] = created.body.vouchers;
  const before = await points(buyerId);

  const voided = await request('POST', `/api/game-point-vouchers/${spoiled.id}/void`, admin);
  assert.equal(voided.status, 200);
  assert.equal(voided.body.status, 'void');
  assert.equal((await request('POST', `/api/game-point-vouchers/${spoiled.id}/void`, admin)).status, 400);
  const cancelled = await request('POST', '/api/game-wallet/redeem', buyer, { code: spoiled.code, request_id: 'voucher_void_request_0001' });
  assert.equal(cancelled.status, 400);
  assert.match(cancelled.body.error, /cancelled/i);

  await db.execute({ sql: "UPDATE game_point_vouchers SET expires_at = date('now', '-1 day') WHERE id = ?", args: [expired.id] });
  const stale = await request('POST', '/api/game-wallet/redeem', buyer, { code: expired.code, request_id: 'voucher_expiry_request_001' });
  assert.equal(stale.status, 400);
  assert.match(stale.body.error, /expired/i);

  const unknown = await request('POST', '/api/game-wallet/redeem', buyer, { code: newVoucherCode(), request_id: 'voucher_unknown_request_01' });
  assert.equal(unknown.status, 404);
  assert.equal((await request('POST', '/api/game-wallet/redeem', buyer, { code: 'GP-0000-0000-0000', request_id: 'voucher_bad_code_request_01' })).status, 400);
  assert.equal((await request('POST', '/api/game-wallet/redeem', buyer, { code: expired.code, request_id: 'short' })).status, 400);
  assert.equal(await points(buyerId), before);

  // A card already used cannot be cancelled: its points are in a wallet.
  const used = await one(db, "SELECT id FROM game_point_vouchers WHERE status = 'redeemed' ORDER BY id LIMIT 1");
  const refused = await request('POST', `/api/game-point-vouchers/${used.id}/void`, admin);
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /used card/i);
});

test('the stock list filters by status, batch and code, and totals what is printed', async () => {
  const all = await request('GET', '/api/game-point-vouchers', admin);
  assert.equal(all.status, 200);
  assert.equal(all.body.totals.cards, all.body.vouchers.length);
  assert.ok(all.body.vouchers.every((voucher) => voucher.qr === undefined)); // images only when asked for
  assert.deepEqual(all.body.batches.map((batch) => batch.batch).sort(), ['DEC-A', 'DEC-B', 'DEC-C']);

  const batch = await request('GET', '/api/game-point-vouchers?batch=DEC-A', admin);
  assert.equal(batch.body.vouchers.length, 3);
  assert.equal(batch.body.totals.cards, 3);
  assert.equal(batch.body.totals.active, 3);
  assert.equal(batch.body.totals.points, 1500);
  assert.equal(batch.body.totals.active_price, 150000);

  const redeemed = await request('GET', '/api/game-point-vouchers?status=redeemed', admin);
  assert.ok(redeemed.body.vouchers.every((voucher) => voucher.status === 'redeemed'));
  assert.equal(redeemed.body.totals.redeemed_points, 1500);
  assert.equal(redeemed.body.vouchers[0].redeemed_by_username, 'voucher-buyer');

  const one = await request('GET', `/api/game-point-vouchers?search=${batch.body.vouchers[0].code.toLowerCase()}`, admin);
  assert.equal(one.body.vouchers.length, 1);
  assert.equal(one.body.vouchers[0].code, batch.body.vouchers[0].code);

  const sheet = await request('GET', '/api/game-point-vouchers?batch=DEC-A&include_qr=1', admin);
  assert.ok(sheet.body.vouchers.every((voucher) => /^data:image\/png;base64,/.test(voucher.qr)));
  const single = await request('GET', `/api/game-point-vouchers/${batch.body.vouchers[0].id}`, admin);
  assert.equal(single.body.code, batch.body.vouchers[0].code);
  assert.match(single.body.qr, /^data:image\/png;base64,/);
});
