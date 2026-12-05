import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createClient } from '@libsql/client';
import { applyLateUserColumns } from './helpers/late-user-columns.js';

const directory = mkdtempSync(join(tmpdir(), 'game-points-'));
process.env.TURSO_DATABASE_URL = pathToFileURL(join(directory, 'test.db')).href;
delete process.env.TURSO_AUTH_TOKEN;
process.env.JWT_SECRET = 'isolated-point-test';
process.env.SHAN_LOCAL_GAME = '1';
process.env.NODE_ENV = 'development';
delete process.env.SHAN_ONLINE_GAME;
const { db, one, withTransaction } = await import('../src/db.js');
const { purchaseGamePoints, gamePointBalance } = await import('../src/services/game-points.js');
const { startHumanBanker } = await import('../src/services/shan-banker.js');
const { openNextHand } = await import('../src/services/shan-hands.js');
const { holdBet } = await import('../src/services/shan-bets.js');
const { settleHeldBet } = await import('../src/services/shan-payouts.js');
const { app } = await import('../src/app.js');
const { signToken } = await import('../src/auth.js');
let player, banker;
before(async () => {
  for (const path of ['../db/schema.sql', '../db/seed.sql', '../db/migrations/030_shan_rooms.sql', '../db/migrations/031_shan_game_state.sql', '../db/migrations/032_shan_house_wallet.sql', '../db/migrations/033_shan_presence.sql', '../db/migrations/034_game_points.sql', '../db/migrations/035_shan_minimum_points.sql']) await db.executeMultiple(readFileSync(new URL(path, import.meta.url), 'utf8'));
  await applyLateUserColumns(db);
  player = Number((await one(db, "INSERT INTO users(username,password_hash,role,name,balance,unlimited) VALUES ('points-player','x','user','player',1000000,1) RETURNING id")).id);
  banker = Number((await one(db, "INSERT INTO users(username,password_hash,role,name,balance) VALUES ('points-banker','x','user','banker',1000000) RETURNING id")).id);
});
after(() => { db.close(); try { rmSync(directory, { recursive: true, force: true }); } catch {} });

test('purchase debits 100 currency per point once, and unlimited cannot purchase on credit', async () => {
  const result = await withTransaction((tx) => purchaseGamePoints(tx, player, 3000, 'point_purchase_test_001'));
  assert.equal(result.balance, 3000);
  assert.equal(Number((await one(db, 'SELECT balance FROM users WHERE id = ?', [player])).balance), 700000);
  assert.equal((await withTransaction((tx) => purchaseGamePoints(tx, player, 3000, 'point_purchase_test_001'))).replay, true);
  await assert.rejects(withTransaction((tx) => purchaseGamePoints(tx, player, 3001, 'point_purchase_test_001')), /request id/i);
  await assert.rejects(withTransaction((tx) => purchaseGamePoints(tx, player, 7001, 'point_purchase_test_002')), /balance/i);
  assert.equal(Number((await one(db, 'SELECT balance FROM users WHERE id = ?', [player])).balance), 700000);
  assert.equal(await gamePointBalance(db, player), 3000);
});

test('a retried purchase with the same id cannot be applied twice', async () => {
  const startCash = Number((await one(db, 'SELECT balance FROM users WHERE id = ?', [banker])).balance);
  const first = await withTransaction((tx) => purchaseGamePoints(tx, banker, 1, 'point_retry_unique_0001'));
  const retry = await withTransaction((tx) => purchaseGamePoints(tx, banker, 1, 'point_retry_unique_0001'));
  assert.equal(first.replay, false);
  assert.equal(retry.replay, true);
  assert.equal(Number((await one(db, 'SELECT balance FROM users WHERE id = ?', [banker])).balance), startCash - 100);
});

test('a failed point credit rolls the lottery debit back', async () => {
  const user = Number((await one(db, "INSERT INTO users(username,password_hash,role,name,balance) VALUES ('points-limit','x','user','limit',1000) RETURNING id")).id);
  await db.execute({ sql: 'INSERT INTO game_point_wallets(user_id,balance) VALUES (?,?)', args: [user, Number.MAX_SAFE_INTEGER] });
  await assert.rejects(withTransaction((tx) => purchaseGamePoints(tx, user, 1, 'point_limit_test_00001')), /limit/i);
  assert.equal(Number((await one(db, 'SELECT balance FROM users WHERE id = ?', [user])).balance), 1000);
  assert.equal(await gamePointBalance(db, user), Number.MAX_SAFE_INTEGER);
});

test('banker funding, bets and winnings use game points and never touch lottery balances', async () => {
  await withTransaction((tx) => purchaseGamePoints(tx, banker, 5000, 'point_banker_purchase_01'));
  const room = Number((await one(db, 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', [banker])).id);
  for (const id of [banker, player]) await db.execute({ sql: 'INSERT INTO shan_room_members(room_id,user_id) VALUES (?,?)', args: [room, id] });
  const turn = await withTransaction((tx) => startHumanBanker(tx, { roomId: room, userId: banker, bankroll: 5000 }));
  const hand = await withTransaction((tx) => openNextHand(tx, turn.id));
  const bet = await withTransaction((tx) => holdBet(tx, { handId: hand.id, userId: player, stake: 500, requestId: 'point_bet_test_000001' }));
  assert.equal(await gamePointBalance(db, player), 1500);
  assert.equal(await gamePointBalance(db, banker), 1);
  await db.execute({ sql: "UPDATE shan_hands SET status = 'playing' WHERE id = ?", args: [hand.id] });
  await withTransaction((tx) => settleHeldBet(tx, { betId: bet.id, outcome: 'win', multiplier: 1 }));
  assert.equal(await gamePointBalance(db, player), 3475);
  assert.equal(Number((await one(db, 'SELECT balance FROM users WHERE id = ?', [player])).balance), 700000);
  assert.equal(Number((await one(db, 'SELECT balance FROM users WHERE id = ?', [banker])).balance), 499900);
});

test('migration refuses active game and nonempty old-unit house wallet', async () => {
  const scratch = createClient({ url: pathToFileURL(join(directory, 'guard.db')).href });
  try {
    for (const path of ['../db/schema.sql', '../db/seed.sql', '../db/migrations/030_shan_rooms.sql', '../db/migrations/031_shan_game_state.sql', '../db/migrations/032_shan_house_wallet.sql', '../db/migrations/033_shan_presence.sql']) await scratch.executeMultiple(readFileSync(new URL(path, import.meta.url), 'utf8'));
    await applyLateUserColumns(scratch);
    await scratch.execute('UPDATE shan_house_wallet SET balance = 1 WHERE id = 1');
    await assert.rejects(scratch.executeMultiple(readFileSync(new URL('../db/migrations/034_game_points.sql', import.meta.url), 'utf8')), /constraint/i);
    assert.equal(Number((await one(scratch, "SELECT value FROM settings WHERE key = 'schema_version'")).value), 33);
    await scratch.execute('UPDATE shan_house_wallet SET balance = 0 WHERE id = 1');
    const user = Number((await one(scratch, "INSERT INTO users(username,password_hash,role,name) VALUES ('guard-user','x','user','guard') RETURNING id")).id);
    const room = Number((await one(scratch, 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', [user])).id);
    await scratch.execute({ sql: "INSERT INTO shan_banker_turns(room_id,banker_user_id,banker_is_bot,initial_bankroll,remaining_bankroll,status) VALUES (?, ?, 0, 5000, 5000, 'active')", args: [room, user] });
    await assert.rejects(scratch.executeMultiple(readFileSync(new URL('../db/migrations/034_game_points.sql', import.meta.url), 'utf8')), /constraint/i);
    assert.equal(Number((await one(scratch, "SELECT value FROM settings WHERE key = 'schema_version'")).value), 33);
  } finally { scratch.close(); }
});

test('wallet API restricts purchase and history to the authenticated account', async () => {
  const user = await one(db, "INSERT INTO users(username,password_hash,role,name,balance) VALUES ('api-points','x','user','api',10000) RETURNING id,role");
  const admin = await one(db, "INSERT INTO users(username,password_hash,role,name,balance) VALUES ('api-points-admin','x','admin','admin',0) RETURNING id,role");
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/game-wallet`;
  const headers = { authorization: `Bearer ${signToken(user)}`, 'content-type': 'application/json' };
  try {
    assert.equal((await fetch(base)).status, 401);
    assert.equal((await fetch(base, { headers: { authorization: `Bearer ${signToken(admin)}` } })).status, 403);
    const body = JSON.stringify({ points: 10, request_id: 'api_points_purchase_0001' });
    process.env.SHAN_LOCAL_GAME = '0';
    assert.equal((await fetch(`${base}/purchase`, { method: 'POST', headers, body })).status, 404);
    process.env.SHAN_LOCAL_GAME = '1';
    const buy = await fetch(`${base}/purchase`, { method: 'POST', headers, body });
    assert.equal(buy.status, 200);
    assert.equal((await buy.json()).balance, 10);
    const retry = await fetch(`${base}/purchase`, { method: 'POST', headers, body });
    assert.equal((await retry.json()).replay, true);
    const data = await (await fetch(base, { headers })).json();
    assert.equal(data.balance, 10);
    assert.equal(data.transactions.length, 1);
    assert.equal((await fetch(`${base}/withdraw`, { method: 'POST', headers, body: '{}' })).status, 404);
  } finally { await new Promise((resolve) => server.close(resolve)); }
});
