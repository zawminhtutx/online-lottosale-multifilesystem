import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { enablePointFixture } from './helpers/shan-point-fixture.js';
import { applyLateUserColumns } from './helpers/late-user-columns.js';

const directory = mkdtempSync(join(tmpdir(), 'shan-game-api-test-'));
process.env.TURSO_DATABASE_URL = pathToFileURL(join(directory, 'test.db')).href;
delete process.env.TURSO_AUTH_TOKEN;
process.env.JWT_SECRET = 'local-test-secret';
// Exercise the common game routes against an isolated local database.
process.env.SHAN_LOCAL_GAME = '1';
process.env.NODE_ENV = 'development';
const { db, withTransaction } = await import('../src/db.js');
const { settleHeldBet } = await import('../src/services/shan-payouts.js');
const { app } = await import('../src/app.js');
const { signToken } = await import('../src/auth.js');
const { mustDraw } = await import('../src/services/shan-actions.js');
let server, base, banker, player, admin;

before(async () => {
  for (const path of ['../db/schema.sql', '../db/seed.sql', '../db/migrations/030_shan_rooms.sql', '../db/migrations/031_shan_game_state.sql', '../db/migrations/038_shan_room_time.sql', '../db/migrations/039_shan_room_kinds.sql']) {
    await db.executeMultiple(readFileSync(new URL(path, import.meta.url), 'utf8'));
  }
  await applyLateUserColumns(db);
  await enablePointFixture(db);
  // After the point fixture: migration 035 in it rebuilds shan_banker_turns by `SELECT *`,
  // so the turn's top-up column is added once that rebuild is behind us.
  for (const late of ['040_shan_banker_topup.sql', '041_shan_room_banker_mode.sql']) {
    await db.executeMultiple(readFileSync(new URL(`../db/migrations/${late}`, import.meta.url), 'utf8'));
  }
  const rows = [];
  for (const [name, balance] of [['prod-banker', 50000], ['prod-player', 20000]]) {
    const row = (await db.execute({ sql: `INSERT INTO users(username, password_hash, role, name, balance) VALUES (?, 'unused', 'user', ?, ?) RETURNING id, role`, args: [name, name, balance] })).rows[0];
    rows.push(signToken(row));
  }
  [banker, player] = rows;
  const adminRow = (await db.execute("INSERT INTO users(username, password_hash, role, name, balance) VALUES ('fee-admin', 'unused', 'admin', 'fee-admin', 0) RETURNING id, role")).rows[0];
  admin = signToken(adminRow);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  base = `http://127.0.0.1:${server.address().port}`;
});

test('admin fee changes apply to new banker turns and stay fixed during a turn', async () => {
  const settings = { bankroll: 30000, mode: 'auto', stand_at: 5, catch_enabled: true, player_win_fee_percent: 11, banker_profit_fee_percent: 17 };
  assert.equal((await request('PUT', '/api/shan/settings', player, settings)).status, 403);
  assert.equal((await request('PUT', '/api/shan/settings', admin, { ...settings, player_win_fee_percent: 101 })).status, 400);
  assert.equal((await request('PUT', '/api/shan/settings', admin, settings)).status, 200);
  const bankerId = Number((await db.execute("SELECT id FROM users WHERE username = 'prod-banker'")).rows[0].id);
  const playerId = Number((await db.execute("SELECT id FROM users WHERE username = 'prod-player'")).rows[0].id);
  const roomId = Number((await db.execute({ sql: 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', args: [bankerId] })).rows[0].id);
  for (const id of [bankerId, playerId]) await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [roomId, id] });
  const stale = await request('POST', `/api/shan/rooms/${roomId}/banker`, banker, { bankroll: 10000, accept_rules: true, expected_fees: { player_win_fee_percent: 5, banker_profit_fee_percent: 5 } });
  assert.equal(stale.status, 400);
  const turn = await request('POST', `/api/shan/rooms/${roomId}/banker`, banker, { bankroll: 10000, accept_rules: true, expected_fees: { player_win_fee_percent: 11, banker_profit_fee_percent: 17 } });
  assert.equal(turn.status, 201);
  assert.equal((await request('PUT', '/api/shan/settings', admin, { ...settings, player_win_fee_percent: 2, banker_profit_fee_percent: 3 })).status, 200);
  const view = await request('GET', `/api/shan/rooms/${roomId}/game`, player);
  assert.equal(view.body.turn.player_win_fee_percent, 11);
  assert.equal(view.body.turn.banker_profit_fee_percent, 17);
  const hand = await request('POST', `/api/shan/turns/${turn.body.id}/hands`, banker, {});
  const bet = await request('POST', `/api/shan/hands/${hand.body.id}/bets`, player, { stake: 1000, request_id: 'fee_snapshot_test_01' });
  assert.equal(bet.status, 200);
  await db.execute({ sql: "UPDATE shan_hands SET status = 'playing' WHERE id = ?", args: [hand.body.id] });
  const result = await withTransaction((tx) => settleHeldBet(tx, { betId: Number(bet.body.id), outcome: 'win', multiplier: 1 }));
  assert.equal(result.fee, 110);
  await db.execute({ sql: "UPDATE shan_hands SET status = 'settled' WHERE id = ?", args: [hand.body.id] });
  await db.execute({ sql: 'UPDATE shan_banker_turns SET hands_played = 5, remaining_bankroll = 12000 WHERE id = ?', args: [turn.body.id] });
  const finish = await request('POST', `/api/shan/turns/${turn.body.id}/finish`, banker, {});
  assert.equal(finish.status, 200);
  assert.equal(finish.body.commission, 340);
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
  try { rmSync(directory, { recursive: true, force: true }); } catch { /* SQLite may release later on Windows. */ }
});

async function request(method, path, token, body) {
  const response = await fetch(base + path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  return { status: response.status, body: await response.json() };
}

test('production route is unavailable without valid room membership', async () => {
  // banker has no room yet — any action should fail
  assert.equal((await request('POST', '/api/shan/hands/999/bets', banker, { stake: 500, request_id: 'prod_no_room_0001' })).status, 404);
  assert.equal((await request('POST', '/api/shan/turns/999/hands', banker, {})).status, 404);
});

test('accepts bets above banker coverage while reserving player funds', async () => {
  const bankerId = Number((await db.execute("SELECT id FROM users WHERE username = 'prod-banker'")).rows[0].id);
  const playerId = Number((await db.execute("SELECT id FROM users WHERE username = 'prod-player'")).rows[0].id);
  const third = (await db.execute("INSERT INTO users(username, password_hash, role, name, balance) VALUES ('exposure-player', 'unused', 'user', 'exposure-player', 20000) RETURNING id, role")).rows[0];
  const thirdToken = signToken(third);
  const roomId = Number((await db.execute({ sql: 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', args: [bankerId] })).rows[0].id);
  for (const id of [bankerId, playerId, Number(third.id)]) await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [roomId, id] });
  const turn = await request('POST', `/api/shan/rooms/${roomId}/banker`, banker, { bankroll: 5000, accept_rules: true });
  assert.equal(turn.status, 201);
  const hand = await request('POST', `/api/shan/turns/${turn.body.id}/hands`, banker, {});
  const first = { stake: 500, request_id: 'exposure_first_bet_01' };
  assert.equal((await request('POST', `/api/shan/hands/${hand.body.id}/bets`, player, first)).status, 200);
  assert.equal((await request('POST', `/api/shan/hands/${hand.body.id}/bets`, player, first)).body.replay, true);
  const accepted = await request('POST', `/api/shan/hands/${hand.body.id}/bets`, thirdToken, { stake: 1500, request_id: 'exposure_second_bet_01' });
  assert.equal(accepted.status, 200);
  assert.equal(Number((await db.execute({ sql: 'SELECT balance FROM game_point_wallets WHERE user_id = ?', args: [Number(third.id)] })).rows[0].balance), 12500); // 1,500 at the top odds of five
  assert.equal(Number((await db.execute({ sql: "SELECT COUNT(*) AS n FROM shan_bets WHERE hand_id = ? AND status = 'held'", args: [hand.body.id] })).rows[0].n), 2);
});

test('simultaneous bets can exceed the banker reserve', async () => {
  const bankerId = Number((await db.execute("SELECT id FROM users WHERE username = 'prod-banker'")).rows[0].id);
  const players = [];
  for (let i = 0; i < 2; i++) {
    const row = (await db.execute({ sql: "INSERT INTO users(username, password_hash, role, name, balance) VALUES (?, 'unused', 'user', ?, 10000) RETURNING id, role", args: [`concurrent-${i}`, `concurrent-${i}`] })).rows[0];
    players.push({ id: Number(row.id), token: signToken(row) });
  }
  const roomId = Number((await db.execute({ sql: 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', args: [bankerId] })).rows[0].id);
  for (const id of [bankerId, ...players.map((p) => p.id)]) await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [roomId, id] });
  const turn = await request('POST', `/api/shan/rooms/${roomId}/banker`, banker, { bankroll: 5000, accept_rules: true });
  assert.equal(turn.status, 201);
  const hand = await request('POST', `/api/shan/turns/${turn.body.id}/hands`, banker, {});
  const results = await Promise.all(players.map((p, i) => request('POST', `/api/shan/hands/${hand.body.id}/bets`, p.token,
    { stake: 1000, request_id: `concurrent_bet_request_${i}` })));
  assert.equal(results.filter((r) => r.status === 200).length, 2);
  const held = (await db.execute({ sql: "SELECT SUM(stake) AS total, COUNT(*) AS n FROM shan_bets WHERE hand_id = ? AND status = 'held'", args: [hand.body.id] })).rows[0];
  assert.equal(Number(held.n), 2);
  assert.equal(Number(held.total) * 3, 6000);
});

test('local-only endpoints are blocked without SHAN_LOCAL_GAME', async () => {
  const bankerRow = (await db.execute("SELECT id FROM users WHERE username = 'prod-banker'")).rows[0];
  const room = (await db.execute({ sql: 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', args: [Number(bankerRow.id)] })).rows[0];
  await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [Number(room.id), Number(bankerRow.id)] });
  delete process.env.SHAN_LOCAL_GAME;
  try { assert.equal((await request('POST', `/api/shan/local/rooms/${room.id}/bot`, banker, {})).status, 404); }
  finally { process.env.SHAN_LOCAL_GAME = '1'; }
});

test('human banker turn runs end-to-end on the production route', async () => {
  const bankerId = Number((await db.execute("SELECT id FROM users WHERE username = 'prod-banker'")).rows[0].id);
  const playerId = Number((await db.execute("SELECT id FROM users WHERE username = 'prod-player'")).rows[0].id);
  await db.execute({ sql: 'UPDATE users SET balance = 50000 WHERE id = ?', args: [bankerId] });
  await db.execute({ sql: 'UPDATE users SET balance = 20000 WHERE id = ?', args: [playerId] });

  // Create a room with both users
  const room = (await db.execute({ sql: 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', args: [bankerId] })).rows[0];
  for (const id of [bankerId, playerId]) {
    await db.execute({ sql: 'INSERT OR IGNORE INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [Number(room.id), id] });
  }

  // Start human banker turn
  const turn = await request('POST', `/api/shan/rooms/${room.id}/banker`, banker, { bankroll: 10000, accept_rules: true });
  assert.equal(turn.status, 201);
  assert.ok(turn.body.id > 0);
  assert.equal(Number((await db.execute({ sql: 'SELECT balance FROM game_point_wallets WHERE user_id = ?', args: [bankerId] })).rows[0].balance), 40000);

  // Banker opens next hand
  const hand = await request('POST', `/api/shan/turns/${turn.body.id}/hands`, banker, {});
  assert.equal(hand.status, 201);
  assert.equal(hand.body.hand_number, 1);

  // Player bets
  const bet = await request('POST', `/api/shan/hands/${hand.body.id}/bets`, player, { stake: 1000, request_id: 'prod_full_game_bet_01' });
  assert.equal(bet.status, 200);
  assert.ok(bet.body.reserved >= 1000);

  // Banker cannot take action on another's hand
  const wrongHand = await request('POST', `/api/shan/hands/${hand.body.id}/draw`, player, {});
  assert.equal(wrongHand.status, 404); // player has no bet in playing state yet — betting phase

  // Banker deals
  const dealt = await request('POST', `/api/shan/hands/${hand.body.id}/deal`, banker, {});
  assert.equal(dealt.status, 200);

  // Player acts (draw or stand based on hand)
  const game = (await request('GET', `/api/shan/rooms/${room.id}/game`, player)).body;
  assert.equal(game.hand.status, 'playing');
  assert.equal(game.hand.own_cards.length, 2);
  if (game.hand.available_actions.length) {
    const action = game.hand.available_actions.includes('stand') ? 'stand' : 'draw';
    const acted = await request('POST', `/api/shan/hands/${hand.body.id}/${action}`, player, {});
    assert.equal(acted.status, 200);
  }

  const bankerView = (await request('GET', `/api/shan/rooms/${room.id}/game`, banker)).body;
  // Nought to three, A+9 among them, must take a third card before the hand can settle.
  if (mustDraw(bankerView.hand.own_cards)) assert.equal((await request('POST', `/api/shan/hands/${hand.body.id}/banker-draw`, banker, {})).status, 200);

  // Banker finishes hand
  const finished = await request('POST', `/api/shan/hands/${hand.body.id}/finish`, banker, {});
  assert.equal(finished.status, 200);
  assert.ok(Array.isArray(finished.body.settlements));
  const after = (await request('GET', `/api/shan/rooms/${room.id}/game`, player)).body;
  assert.equal(after.catch_events.at(-1).single_opponent, true);
  assert.equal(after.catch_events.at(-1).caught, false);
  assert.ok(after.catch_events.at(-1).player_cards.length >= 2);

  // Banker cannot open more than 5 hands total — fast-forward hands_played and test finishing turn
  await db.execute({ sql: 'UPDATE shan_banker_turns SET hands_played = 5 WHERE id = ?', args: [turn.body.id] });
  const done = await request('POST', `/api/shan/turns/${turn.body.id}/finish`, banker, {});
  assert.equal(done.status, 200);
  assert.ok('bankerReturn' in done.body);
});

test('wrong user cannot act as banker on production route', async () => {
  const bankerId = Number((await db.execute("SELECT id FROM users WHERE username = 'prod-banker'")).rows[0].id);
  const playerId = Number((await db.execute("SELECT id FROM users WHERE username = 'prod-player'")).rows[0].id);
  await db.execute({ sql: 'UPDATE users SET balance = 50000 WHERE id = ?', args: [bankerId] });
  await db.execute({ sql: 'UPDATE users SET balance = 20000 WHERE id = ?', args: [playerId] });

  const room = (await db.execute({ sql: 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', args: [bankerId] })).rows[0];
  for (const id of [bankerId, playerId]) {
    await db.execute({ sql: 'INSERT OR IGNORE INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [Number(room.id), id] });
  }
  const turn = await request('POST', `/api/shan/rooms/${room.id}/banker`, banker, { bankroll: 10000, accept_rules: true });
  assert.equal(turn.status, 201);
  const hand = await request('POST', `/api/shan/turns/${turn.body.id}/hands`, banker, {});
  assert.equal(hand.status, 201);

  // Player cannot deal
  assert.equal((await request('POST', `/api/shan/hands/${hand.body.id}/deal`, player, {})).status, 403);
  // Player cannot open next hand
  assert.equal((await request('POST', `/api/shan/turns/${turn.body.id}/hands`, player, {})).status, 403);
  // Player cannot finish turn
  assert.equal((await request('POST', `/api/shan/turns/${turn.body.id}/finish`, player, {})).status, 403);
});
