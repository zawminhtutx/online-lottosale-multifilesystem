import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { enablePointFixture } from './helpers/shan-point-fixture.js';
import { applyLateUserColumns } from './helpers/late-user-columns.js';

const directory = mkdtempSync(join(tmpdir(), 'shan-house-'));
process.env.TURSO_DATABASE_URL = pathToFileURL(join(directory, 'house.db')).href;
delete process.env.TURSO_AUTH_TOKEN;
process.env.JWT_SECRET = 'local-house-test-secret';
process.env.SHAN_LOCAL_GAME = '1';
process.env.NODE_ENV = 'development';
const { db, withTransaction } = await import('../src/db.js');
const { app } = await import('../src/app.js');
const { signToken } = await import('../src/auth.js');
const { startFundedBotBanker, finishTestBotBanker, startHumanBanker, finishDisconnectedBanker } = await import('../src/services/shan-banker.js');
const { openNextHand } = await import('../src/services/shan-hands.js');
const { holdBet } = await import('../src/services/shan-bets.js');
const { settleHeldBet } = await import('../src/services/shan-payouts.js');
const { reconcileLocalBotClock } = await import('../src/services/shan-local-clock.js');
const { addLocalPublicBotBet } = await import('../src/services/shan-local-bot-player.js');
const { moveShanHouseFunds } = await import('../src/services/shan-house-wallet.js');
let server, base, admin, player;

before(async () => {
  for (const path of ['../db/schema.sql', '../db/seed.sql', '../db/migrations/030_shan_rooms.sql', '../db/migrations/031_shan_game_state.sql', '../db/migrations/032_shan_house_wallet.sql', '../db/migrations/038_shan_room_time.sql', '../db/migrations/039_shan_room_kinds.sql']) {
    await db.executeMultiple(readFileSync(new URL(path, import.meta.url), 'utf8'));
  }
  await applyLateUserColumns(db);
  await enablePointFixture(db, { ledger: true, startAt: 33 });
  // After the point fixture: migration 035 in it rebuilds shan_banker_turns by `SELECT *`,
  // so the turn's top-up column is added once that rebuild is behind us.
  for (const late of ['040_shan_banker_topup.sql', '041_shan_room_banker_mode.sql', '053_shan_payout_rates.sql']) {
    await db.executeMultiple(readFileSync(new URL(`../db/migrations/${late}`, import.meta.url), 'utf8'));
  }
  for (const role of ['admin', 'user']) {
    const row = (await db.execute({ sql: `INSERT INTO users(username, password_hash, role, name, balance) VALUES (?, 'unused', ?, ?, 0) RETURNING id, role`, args: [`house-${role}`, role, role] })).rows[0];
    if (role === 'admin') admin = signToken(row); else player = signToken(row);
  }
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  base = `http://127.0.0.1:${server.address().port}`;
});

test('funded bot holds and returns its bankroll exactly once', async () => {
  const userId = Number((await db.execute("SELECT id FROM users WHERE username = 'house-user'")).rows[0].id);
  const room = Number((await db.execute({ sql: 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', args: [userId] })).rows[0].id);
  await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [room, userId] });
  await assert.rejects(withTransaction((tx) => startFundedBotBanker(tx, { roomId: room, userId })), /Insufficient house balance/);
  assert.equal(Number((await db.execute({ sql: 'SELECT COUNT(*) AS n FROM shan_banker_turns WHERE room_id = ?', args: [room] })).rows[0].n), 0);
  assert.equal((await request('POST', '/api/shan/house-wallet/deposit', admin, { amount: 30000, request_id: 'house_bot_funding_0001', note: 'test bot funding' })).status, 200);
  const turn = await withTransaction((tx) => startFundedBotBanker(tx, { roomId: room, userId }));
  assert.equal(Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id = 1')).rows[0].balance), 0);
  await db.execute({ sql: 'UPDATE shan_banker_turns SET hands_played = 5, remaining_bankroll = 33000 WHERE id = ?', args: [turn.id] });
  const result = await withTransaction((tx) => finishTestBotBanker(tx, turn.id));
  assert.deepEqual(result, { turnId: turn.id, bankerReturn: 32850, commission: 150 });
  assert.equal(Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id = 1')).rows[0].balance), 33000);
  await assert.rejects(withTransaction((tx) => finishTestBotBanker(tx, turn.id)), /not found/i);
  const rows = (await db.execute({ sql: 'SELECT type, amount FROM shan_house_transactions WHERE turn_id = ? ORDER BY id', args: [turn.id] })).rows;
  assert.deepEqual(rows.map((row) => [row.type, Number(row.amount)]), [['bankroll_hold', -30000], ['bankroll_return', 32850], ['fee', 150]]);
  assert.equal((await request('POST', '/api/shan/house-wallet/withdraw', admin, { amount: 33000, request_id: 'house_bot_cleanup_0001', note: 'test cleanup' })).status, 200);
});
after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
  try { rmSync(directory, { recursive: true, force: true }); } catch { /* SQLite can release later. */ }
});
async function request(method, path, token, body) {
  const response = await fetch(base + path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: response.status, body: await response.json() };
}

test('admin funds the separate house wallet with an auditable, idempotent ledger', async () => {
  const payload = { amount: 10000, request_id: 'house_deposit_test_0001', note: 'local test funding' };
  assert.equal((await request('GET', '/api/shan/house-wallet', player)).status, 403);
  assert.equal((await request('POST', '/api/shan/house-wallet/deposit', player, payload)).status, 403);
  const first = await request('POST', '/api/shan/house-wallet/deposit', admin, payload);
  assert.equal(first.status, 200);
  assert.equal(first.body.balance, 10000);
  assert.equal((await request('POST', '/api/shan/house-wallet/deposit', admin, payload)).body.replay, true);
  assert.equal((await request('POST', '/api/shan/house-wallet/deposit', admin, { ...payload, amount: 20000 })).status, 400);
  assert.equal((await request('POST', '/api/shan/house-wallet/withdraw', admin, { amount: 10001, request_id: 'house_withdraw_test_001', note: 'test' })).status, 400);
  assert.equal((await request('POST', '/api/shan/house-wallet/withdraw', admin, { amount: 2500, request_id: 'house_withdraw_test_002', note: 'test' })).body.balance, 7500);
  const wallet = (await request('GET', '/api/shan/house-wallet', admin)).body;
  assert.equal(wallet.balance, 7500);
  assert.deepEqual(wallet.transactions.slice(0, 2).map((entry) => entry.amount), [-2500, 10000]);
});

test('a funded bot loss conserves player funds, bankroll, and the player fee', async () => {
  const row = (await db.execute("INSERT INTO users(username, password_hash, role, name, balance) VALUES ('house-bettor', 'unused', 'user', 'bettor', 20000) RETURNING id")).rows[0];
  const userId = Number(row.id);
  const roomId = Number((await db.execute({ sql: 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', args: [userId] })).rows[0].id);
  await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [roomId, userId] });
  assert.equal((await request('POST', '/api/shan/house-wallet/deposit', admin, { amount: 22500, request_id: 'house_game_funding_001', note: 'test game' })).body.balance, 30000);
  const turn = await withTransaction((tx) => startFundedBotBanker(tx, { roomId, userId }));
  const hand = await withTransaction((tx) => openNextHand(tx, turn.id));
  const bet = await withTransaction((tx) => holdBet(tx, { handId: hand.id, userId, stake: 3000, requestId: 'house_bettor_request_001' }));
  await db.execute({ sql: "UPDATE shan_hands SET status = 'playing' WHERE id = ?", args: [hand.id] });
  const settled = await withTransaction((tx) => settleHeldBet(tx, { betId: bet.id, outcome: 'win', multiplier: 1 }));
  assert.equal(settled.fee, 150);
  await db.execute({ sql: "UPDATE shan_hands SET status = 'settled' WHERE id = ?", args: [hand.id] });
  await db.execute({ sql: 'UPDATE shan_banker_turns SET hands_played = 5 WHERE id = ?', args: [turn.id] });
  await withTransaction((tx) => finishTestBotBanker(tx, turn.id));
  const playerBalance = Number((await db.execute({ sql: 'SELECT balance FROM game_point_wallets WHERE user_id = ?', args: [userId] })).rows[0].balance);
  const houseBalance = Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id = 1')).rows[0].balance);
  assert.equal(playerBalance, 22850);
  assert.equal(houseBalance, 27150);
  assert.equal(playerBalance + houseBalance, 50000);
});

test('local public bot takes its bankroll from the funded house wallet', async () => {
  assert.equal((await request('POST', '/api/shan/house-wallet/deposit', admin, { amount: 2850, request_id: 'house_public_funding_01', note: 'test public bot' })).body.balance, 30000);
  const room = await request('POST', '/api/shan/local/public-room/join', player, {});
  assert.equal(room.status, 200);
  const game = await request('GET', `/api/shan/rooms/${room.body.id}/game`, player);
  assert.equal(game.body.turn.banker_is_bot, true);
  assert.equal(Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id = 1')).rows[0].balance), 0);
  const entry = (await db.execute({ sql: "SELECT amount FROM shan_house_transactions WHERE turn_id = ? AND type = 'bankroll_hold'", args: [game.body.turn.id] })).rows[0];
  assert.equal(Number(entry.amount), -30000);
});

test('disconnected banker receives remaining bankroll exactly once', async () => {
  const userId = Number((await db.execute("INSERT INTO users(username, password_hash, role, name, balance) VALUES ('forfeit-banker', 'unused', 'user', 'banker', 5000) RETURNING id")).rows[0].id);
  const roomId = Number((await db.execute({ sql: 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', args: [userId] })).rows[0].id);
  await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [roomId, userId] });
  const turn = await withTransaction((tx) => startHumanBanker(tx, { roomId, userId, bankroll: 5000 }));
  await db.execute({ sql: "UPDATE shan_banker_turns SET banker_taken_over = 1, rules_accepted_at = datetime('now') WHERE id = ?", args: [turn.id] });
  assert.equal((await withTransaction((tx) => finishDisconnectedBanker(tx, turn.id))).bankerReturn, 5000);
  assert.equal(Number((await db.execute({ sql: 'SELECT balance FROM game_point_wallets WHERE user_id = ?', args: [userId] })).rows[0].balance), 5000);
  await assert.rejects(withTransaction((tx) => finishDisconnectedBanker(tx, turn.id)), /not found/i);
});

test('local bot player reserves and returns house funds instead of minting balance', async () => {
  const adminId = Number((await db.execute("SELECT id FROM users WHERE username = 'house-admin'")).rows[0].id);
  await withTransaction((tx) => moveShanHouseFunds(tx, { requestId: 'house_bot_player_fund_01', type: 'deposit', amount: 5000, actorId: adminId, note: 'isolated test funding' }));
  const user = (await db.execute("INSERT INTO users(username, password_hash, role, name, balance) VALUES ('house-human-banker', 'unused', 'user', 'banker', 5000) RETURNING id, role")).rows[0];
  const userId = Number(user.id);
  const token = signToken(user);
  const roomId = Number((await db.execute({ sql: 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', args: [userId] })).rows[0].id);
  await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [roomId, userId] });
  await db.execute({ sql: 'UPDATE shan_rooms SET banker_bankroll = 5000 WHERE id = ?', args: [roomId] });
  await db.execute({ sql: "UPDATE settings SET value = ? WHERE key = 'shan_local_public_room'", args: [String(roomId)] });
  const turn = await request('POST', `/api/shan/local/rooms/${roomId}/banker`, token, { bankroll: 5000, accept_rules: true });
  assert.equal(turn.status, 201);
  const hand = (await db.execute({ sql: 'SELECT id FROM shan_hands WHERE turn_id = ?', args: [turn.body.id] })).rows[0];
  const bet = (await db.execute({ sql: 'SELECT * FROM shan_bets WHERE hand_id = ?', args: [hand.id] })).rows[0];
  assert.equal(Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id = 1')).rows[0].balance), 2500);
  await withTransaction((tx) => addLocalPublicBotBet(tx, Number(hand.id)));
  assert.equal(Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id = 1')).rows[0].balance), 2500);
  await db.execute({ sql: "UPDATE shan_hands SET status = 'playing' WHERE id = ?", args: [hand.id] });
  const settlement = await withTransaction((tx) => settleHeldBet(tx, { betId: Number(bet.id), outcome: 'loss', multiplier: 1 }));
  assert.equal(settlement.bankroll, 5500);
  assert.equal(Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id = 1')).rows[0].balance), 4500);
  assert.equal(Number((await db.execute({ sql: 'SELECT balance FROM game_point_wallets WHERE user_id = ?', args: [bet.user_id] })).rows[0].balance), 0);
  assert.equal(4500 + settlement.bankroll, 10000);
});

test('a house top-up allows a missing bot player to join an already open hand once', async () => {
  const adminId = Number((await db.execute("SELECT id FROM users WHERE username = 'house-admin'")).rows[0].id);
  const available = Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id = 1')).rows[0].balance);
  if (available) await withTransaction((tx) => moveShanHouseFunds(tx, { requestId: 'house_low_balance_reset_01', type: 'withdraw', amount: available, actorId: adminId, note: 'isolated test reset' }));
  const user = (await db.execute("INSERT INTO users(username, password_hash, role, name, balance) VALUES ('banker-topup-test', 'unused', 'user', 'banker', 5000) RETURNING id, role")).rows[0];
  const roomId = Number((await db.execute({ sql: 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', args: [Number(user.id)] })).rows[0].id);
  await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [roomId, Number(user.id)] });
  await db.execute({ sql: 'UPDATE shan_rooms SET banker_bankroll = 5000 WHERE id = ?', args: [roomId] });
  await db.execute({ sql: "UPDATE settings SET value = ? WHERE key = 'shan_local_public_room'", args: [String(roomId)] });
  const turn = await request('POST', `/api/shan/local/rooms/${roomId}/banker`, signToken(user), { bankroll: 5000, accept_rules: true });
  assert.equal(turn.status, 201);
  const handId = Number((await db.execute({ sql: 'SELECT id FROM shan_hands WHERE turn_id = ?', args: [turn.body.id] })).rows[0].id);
  assert.equal(Number((await db.execute({ sql: 'SELECT COUNT(*) AS n FROM shan_bets WHERE hand_id = ?', args: [handId] })).rows[0].n), 0);
  await withTransaction((tx) => moveShanHouseFunds(tx, { requestId: 'house_bot_topup_test_0001', type: 'deposit', amount: 2500, actorId: adminId, note: 'isolated test topup' }));
  await reconcileLocalBotClock();
  await reconcileLocalBotClock();
  assert.equal(Number((await db.execute({ sql: 'SELECT COUNT(*) AS n FROM shan_bets WHERE hand_id = ?', args: [handId] })).rows[0].n), 1);
  assert.equal(Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id = 1')).rows[0].balance), 0);
  await withTransaction((tx) => moveShanHouseFunds(tx, { requestId: 'house_restore_after_test_01', type: 'deposit', amount: 4500, actorId: adminId, note: 'isolated test restore' }));
});

test('local bot player win returns its profit and fee to the house without creating funds', async () => {
  const user = (await db.execute("INSERT INTO users(username, password_hash, role, name, balance) VALUES ('house-human-banker2', 'unused', 'user', 'banker', 5000) RETURNING id, role")).rows[0];
  const userId = Number(user.id);
  const roomId = Number((await db.execute({ sql: 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', args: [userId] })).rows[0].id);
  await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [roomId, userId] });
  await db.execute({ sql: 'UPDATE shan_rooms SET banker_bankroll = 5000 WHERE id = ?', args: [roomId] });
  await db.execute({ sql: "UPDATE settings SET value = ? WHERE key = 'shan_local_public_room'", args: [String(roomId)] });
  const turn = await request('POST', `/api/shan/local/rooms/${roomId}/banker`, signToken(user), { bankroll: 5000, accept_rules: true });
  assert.equal(turn.status, 201);
  const hand = (await db.execute({ sql: 'SELECT id FROM shan_hands WHERE turn_id = ?', args: [turn.body.id] })).rows[0];
  const bet = (await db.execute({ sql: 'SELECT * FROM shan_bets WHERE hand_id = ?', args: [hand.id] })).rows[0];
  await db.execute({ sql: "UPDATE shan_hands SET status = 'playing' WHERE id = ?", args: [hand.id] });
  const settlement = await withTransaction((tx) => settleHeldBet(tx, { betId: Number(bet.id), outcome: 'win', multiplier: 1 }));
  assert.equal(settlement.fee, 25);
  assert.equal(settlement.bankroll, 4500);
  assert.equal(Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id = 1')).rows[0].balance), 5000);
  assert.equal(Number((await db.execute({ sql: 'SELECT balance FROM game_point_wallets WHERE user_id = ?', args: [bet.user_id] })).rows[0].balance), 0);
  assert.equal(5000 + settlement.bankroll, 9500);
});

// The house bot opposite a player banker has to cover the table's top odds, whatever the admin set
// them to.  It once put by five times its stake and no more, so odds above five failed its bet: the
// player could not take the chair at all, and the clock stopped on the same error every second.
test('the house bot covers its bet at odds above five', async () => {
  const settings = JSON.parse((await db.execute("SELECT value FROM settings WHERE key = 'shan_bot_settings'")).rows[0]?.value ?? '{}');
  const save = (value) => db.execute({ sql: "INSERT OR REPLACE INTO settings(key,value) VALUES ('shan_bot_settings',?)", args: [JSON.stringify(value)] });
  const house = async () => Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id = 1')).rows[0].balance);
  const before = await house();
  const user = (await db.execute("INSERT INTO users(username, password_hash, role, name, balance) VALUES ('house-human-banker3', 'unused', 'user', 'banker', 20000) RETURNING id, role")).rows[0];
  await db.execute({ sql: 'UPDATE game_point_wallets SET balance = 20000 WHERE user_id = ?', args: [Number(user.id)] });
  const roomId = Number((await db.execute({ sql: 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', args: [Number(user.id)] })).rows[0].id);
  await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [roomId, Number(user.id)] });
  await db.execute({ sql: 'UPDATE shan_rooms SET banker_bankroll = 5000 WHERE id = ?', args: [roomId] });
  await db.execute({ sql: "UPDATE settings SET value = ? WHERE key = 'shan_local_public_room'", args: [String(roomId)] });
  await save({ ...settings, trips_times: 8 });
  try {
    const turn = await request('POST', `/api/shan/local/rooms/${roomId}/banker`, signToken(user), { bankroll: 5000, accept_rules: true });
    assert.equal(turn.status, 201, JSON.stringify(turn.body));
    const bet = (await db.execute({ sql: 'SELECT b.* FROM shan_bets b JOIN shan_hands h ON h.id = b.hand_id WHERE h.turn_id = ?', args: [turn.body.id] })).rows[0];
    assert.deepEqual([Number(bet.stake), Number(bet.reserved)], [500, 4000]);
    assert.equal(await house(), before - 4000);
    await db.execute({ sql: "UPDATE shan_hands SET status = 'playing' WHERE turn_id = ?", args: [turn.body.id] });
    await withTransaction((tx) => settleHeldBet(tx, { betId: Number(bet.id), outcome: 'loss', multiplier: 8 }));
    assert.equal(await house(), before - 4000);
  } finally {
    await save(settings);
    await db.execute({ sql: "UPDATE shan_hands SET status = 'settled' WHERE turn_id IN (SELECT id FROM shan_banker_turns WHERE room_id = ?)", args: [roomId] });
    await db.execute({ sql: "UPDATE shan_banker_turns SET status = 'finished' WHERE room_id = ?", args: [roomId] });
  }
});

// Nobody waits out a window there is nothing left to wait for: once every seat at the table has
// staked, the cards come out two seconds later, however much of the admin's window was still to run.
// And once a hand is settled and the cards are in, the next one opens two seconds after that.
test('all stakes in deals two seconds later, and the next hand follows two seconds after settling', async () => {
  await db.execute("DELETE FROM settings WHERE key = 'shan_local_public_room'");
  await request('POST', '/api/shan/house-wallet/deposit', admin, { amount: 30000, request_id: 'house_ready_deal_0001', note: 'ready deal test' });
  const one = (await db.execute("INSERT INTO users(username, password_hash, role, name, balance) VALUES ('ready-one', 'unused', 'user', 'ready-one', 20000) RETURNING id, role")).rows[0];
  const two = (await db.execute("INSERT INTO users(username, password_hash, role, name, balance) VALUES ('ready-two', 'unused', 'user', 'ready-two', 20000) RETURNING id, role")).rows[0];
  const [first, second] = [signToken(one), signToken(two)];
  const room = await request('POST', '/api/shan/local/public-room/join', first, {});
  assert.equal(room.status, 200);
  assert.equal((await request('POST', '/api/shan/local/public-room/join', second, {})).status, 200);
  const handId = (await request('GET', `/api/shan/rooms/${room.body.id}/game`, first)).body.hand.id;

  // One of the two has staked: the other is still being waited for, so the window still stands.
  assert.equal((await request('POST', `/api/shan/local/hands/${handId}/bets`, first, { stake: 3000, request_id: 'ready_deal_bet_0001' })).status, 200);
  const firstBetAt = Date.parse(`${(await db.execute({ sql: "SELECT MAX(created_at) AS at FROM shan_bets WHERE hand_id = ?", args: [handId] })).rows[0].at.replace(' ', 'T')}Z`);
  await reconcileLocalBotClock(firstBetAt + 5000, firstBetAt);
  assert.equal((await db.execute({ sql: 'SELECT status FROM shan_hands WHERE id = ?', args: [handId] })).rows[0].status, 'betting');

  // Both in. Two seconds, and not a moment before, the hand is dealt.
  assert.equal((await request('POST', `/api/shan/local/hands/${handId}/bets`, second, { stake: 3000, request_id: 'ready_deal_bet_0002' })).status, 200);
  const lastBetAt = Date.parse(`${(await db.execute({ sql: "SELECT MAX(created_at) AS at FROM shan_bets WHERE hand_id = ? AND status = 'held'", args: [handId] })).rows[0].at.replace(' ', 'T')}Z`);
  await reconcileLocalBotClock(lastBetAt + 1999, lastBetAt);
  assert.equal((await db.execute({ sql: 'SELECT status FROM shan_hands WHERE id = ?', args: [handId] })).rows[0].status, 'betting');
  await reconcileLocalBotClock(lastBetAt + 2000, lastBetAt);
  assert.notEqual((await db.execute({ sql: 'SELECT status FROM shan_hands WHERE id = ?', args: [handId] })).rows[0].status, 'betting');
  // A bot banker's remaining bankroll is published too, the same as a player banker's.
  const dealt = (await request('GET', `/api/shan/rooms/${room.body.id}/game`, first)).body;
  assert.equal(dealt.turn.banker_is_bot, true);
  assert.ok(Number.isSafeInteger(dealt.turn.remaining_bankroll), 'the table is told what the bot has left');

  // Play the hand out, however the cards fell, and then watch the pause before the next one.
  for (const token of [first, second]) {
    const view = (await request('GET', `/api/shan/rooms/${room.body.id}/game`, token)).body;
    const actions = view.hand?.available_actions ?? [];
    const action = actions.includes('stand') ? 'stand' : actions.includes('draw') ? 'draw' : null;
    if (action) assert.equal((await request('POST', `/api/shan/local/hands/${handId}/${action}`, token, {})).status, 200);
  }
  await reconcileLocalBotClock(Date.now() + 4000, Date.now());
  const settled = (await db.execute({ sql: 'SELECT status, settled_at, turn_id FROM shan_hands WHERE id = ?', args: [handId] })).rows[0];
  assert.equal(settled.status, 'settled');
  const settledAt = Date.parse(`${settled.settled_at.replace(' ', 'T')}Z`);
  const hands = async () => Number((await db.execute({ sql: 'SELECT COUNT(*) AS n FROM shan_hands WHERE turn_id = ?', args: [settled.turn_id] })).rows[0].n);
  // The pass above already stands four seconds past the settle, so the next hand is open by now:
  // what this pins is that it opened on the two-second pause and not on the old long one.
  assert.equal(await hands(), 2);
  // Close the turn through the service, as the clock does when a room empties: raw SQL would mark
  // it finished and leave the bot's bankroll held against the house wallet for every test after.
  await db.execute({ sql: 'DELETE FROM shan_room_members WHERE room_id = ?', args: [room.body.id] });
  await withTransaction((tx) => finishTestBotBanker(tx, settled.turn_id, { emptyRoom: true }));
});

test('public bot waits the betting window out for a seat that has not staked, and restarts it after a server restart', async () => {
  await db.execute("DELETE FROM settings WHERE key = 'shan_local_public_room'");
  await request('POST', '/api/shan/house-wallet/deposit', admin, { amount: 25000, request_id: 'house_clock_funding_001', note: 'clock test' });
  const user = (await db.execute("INSERT INTO users(username, password_hash, role, name, balance) VALUES ('clock-player', 'unused', 'user', 'clock-player', 20000) RETURNING id, role")).rows[0];
  const extra = (await db.execute("INSERT INTO users(username, password_hash, role, name, balance) VALUES ('clock-extra', 'unused', 'user', 'clock-extra', 10000) RETURNING id")).rows[0];
  const token = signToken(user);
  const room = await request('POST', '/api/shan/local/public-room/join', token, {});
  assert.equal(room.status, 200, JSON.stringify(room.body));
  await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [room.body.id, Number(extra.id)] });
  const game = (await request('GET', `/api/shan/rooms/${room.body.id}/game`, token)).body;
  const bet = await request('POST', `/api/shan/local/hands/${game.hand.id}/bets`, token, { stake: 3000, request_id: 'clock_first_bet_00001' });
  assert.equal(bet.status, 200);
  // This test's subject is the betting window, so the pause between hands is pinned well clear of it.
  await db.execute("INSERT OR REPLACE INTO settings(key,value) VALUES ('shan_next_hand_seconds','10')");
  const first = (await db.execute({ sql: 'SELECT created_at FROM shan_bets WHERE id = ?', args: [bet.body.id] })).rows[0].created_at;
  const firstAt = Date.parse(`${first.replace(' ', 'T')}Z`);
  assert.equal((await request('POST', `/api/shan/local/hands/${game.hand.id}/bot/deal`, token, {})).status, 400);
  await reconcileLocalBotClock(firstAt + 29999, firstAt);
  assert.equal((await db.execute({ sql: 'SELECT status FROM shan_hands WHERE id = ?', args: [game.hand.id] })).rows[0].status, 'betting');
  const restart = firstAt + 100000;
  await reconcileLocalBotClock(restart + 29999, restart);
  assert.equal((await db.execute({ sql: 'SELECT status FROM shan_hands WHERE id = ?', args: [game.hand.id] })).rows[0].status, 'betting');
  await reconcileLocalBotClock(restart + 30000, restart);
  assert.ok(['playing', 'settled'].includes((await db.execute({ sql: 'SELECT status FROM shan_hands WHERE id = ?', args: [game.hand.id] })).rows[0].status));
  let after = (await request('GET', `/api/shan/rooms/${room.body.id}/game`, token)).body;
  if (after.hand.status === 'playing') {
    const actions = after.hand.available_actions;
    const action = actions.includes('stand') ? 'stand' : actions.includes('draw') ? 'draw' : null;
    if (action) assert.equal((await request('POST', `/api/shan/local/hands/${game.hand.id}/${action}`, token, {})).status, 200);
  }
  await reconcileLocalBotClock(Date.now() + 4000, Date.now());
  const settled = (await db.execute({ sql: 'SELECT status, settled_at FROM shan_hands WHERE id = ?', args: [game.hand.id] })).rows[0];
  assert.equal(settled.status, 'settled');
  const settledAt = Date.parse(`${settled.settled_at.replace(' ', 'T')}Z`);
  // The pause between hands, as the admin set it here (shan_next_hand_seconds).
  await reconcileLocalBotClock(settledAt + 9999, settledAt);
  assert.equal(Number((await db.execute({ sql: 'SELECT COUNT(*) AS n FROM shan_hands WHERE turn_id = ?', args: [game.turn.id] })).rows[0].n), 1);
  await reconcileLocalBotClock(settledAt + 10000, settledAt);
  assert.equal(Number((await db.execute({ sql: 'SELECT COUNT(*) AS n FROM shan_hands WHERE turn_id = ?', args: [game.turn.id] })).rows[0].n), 2);
  await db.execute("DELETE FROM settings WHERE key = 'shan_next_hand_seconds'");
});
