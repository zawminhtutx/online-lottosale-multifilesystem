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
  for (const path of ['../db/schema.sql', '../db/seed.sql', '../db/migrations/030_shan_rooms.sql', '../db/migrations/031_shan_game_state.sql', '../db/migrations/032_shan_house_wallet.sql', '../db/migrations/033_shan_presence.sql', '../db/migrations/034_game_points.sql', '../db/migrations/035_shan_minimum_points.sql', '../db/migrations/038_shan_room_time.sql', '../db/migrations/039_shan_room_kinds.sql', '../db/migrations/040_shan_banker_topup.sql', '../db/migrations/041_shan_room_banker_mode.sql']) await db.executeMultiple(readFileSync(new URL(path, import.meta.url), 'utf8'));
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

// ဂိမ်းပွိုင့် ငွေစာရင်း: what each account staked, won and is up or down, with the master and agent
// it belongs to. Points bought with Ks or loaded off a card are listed but never counted as a win.
test('game wallet report shows each account win or loss under its master and agent', async () => {
  const account = async (username, role, parent) =>
    one(db, 'INSERT INTO users(username,password_hash,role,name,parent_id,balance) VALUES (?,\'x\',?,?,?,0) RETURNING id,role',
      [username, role, username, parent]);
  const admin = await account('report-admin', 'admin', null);
  const master = await account('report-master', 'master', null);
  const agent = await account('report-agent', 'agent', Number(master.id));
  const winner = await account('report-winner', 'user', Number(agent.id));
  const loser = await account('report-loser', 'user', Number(agent.id));
  const direct = await account('report-direct', 'user', Number(master.id));
  const quiet = await account('report-quiet', 'user', Number(agent.id)); // never played, no wallet
  const outsider = await account('report-outsider', 'master', null);

  const move = async (user, type, delta, balance) =>
    db.execute({ sql: 'INSERT INTO game_point_transactions(user_id,delta,balance_after,type,note) VALUES (?,?,?,?,?)',
      args: [Number(user.id), delta, balance, type, 'report test'] });
  const wallet = async (user, balance) =>
    db.execute({ sql: 'INSERT INTO game_point_wallets(user_id,balance) VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET balance = excluded.balance',
      args: [Number(user.id), balance] });

  // The winner bought points, staked, won and had one bet refunded; the loser only lost.
  await move(winner, 'purchase', 5000, 5000);
  await move(winner, 'bet', -3000, 2000);
  await move(winner, 'win', 4500, 6500);
  await move(winner, 'refund', 1000, 7500);
  await wallet(winner, 7500);
  await move(loser, 'voucher', 2000, 2000);
  await move(loser, 'bet', -1500, 500);
  await wallet(loser, 500);
  await move(direct, 'bet', -400, 0);
  await move(direct, 'win', 400, 400);
  await wallet(direct, 400);

  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/game-wallet/report`;
  const read = async (query, who = admin) =>
    (await fetch(`${base}${query}`, { headers: { authorization: `Bearer ${signToken(who)}` } })).json();
  const status = async (query, who) =>
    (await fetch(`${base}${query}`, { headers: { authorization: `Bearer ${signToken(who)}` } })).status;
  try {
    const report = await read('');
    const row = (username) => report.accounts.find((entry) => entry.username === username);
    // The tree each account's points sit in.
    assert.equal(row('report-winner').master_username, 'report-master');
    assert.equal(row('report-winner').agent_username, 'report-agent');
    assert.equal(row('report-direct').agent_username, null);
    assert.equal(row('report-direct').master_username, 'report-master');

    // The win or loss is the game's own result: stakes, winnings and refunds, never a top-up.
    assert.equal(row('report-winner').bet, -3000);
    assert.equal(row('report-winner').win, 4500);
    assert.equal(row('report-winner').refund, 1000);
    assert.equal(row('report-winner').purchase, 5000);
    assert.equal(row('report-winner').net, 2500);
    assert.equal(row('report-winner').balance, 7500);
    assert.equal(row('report-winner').hands, 1);
    assert.equal(row('report-loser').voucher, 2000);
    assert.equal(row('report-loser').net, -1500);
    assert.equal(row('report-direct').net, 0);

    // Every player is in the report, played or not; played_only narrows it to the ones who have.
    assert.ok(row('report-quiet'));
    assert.equal(row('report-quiet').net, 0);
    assert.equal(row('report-quiet').balance, 0);
    assert.ok(!(await read('?played_only=1')).accounts.some((entry) => entry.username === 'report-quiet'));
    assert.ok(!report.accounts.some((entry) => entry.role === 'admin'));

    // Filters: role, master, agent, free text and a date window over the sums.
    assert.ok((await read('?role=user')).accounts.every((entry) => entry.role === 'user'));
    const underMaster = await read(`?master_id=${Number(master.id)}&played_only=1`);
    assert.deepEqual(underMaster.accounts.map((entry) => entry.username).sort(), ['report-direct', 'report-loser', 'report-winner']);
    // The master and its agent are in the tree too, so the unnarrowed list holds them as well.
    assert.deepEqual((await read(`?master_id=${Number(master.id)}`)).accounts.map((entry) => entry.username).sort(),
      ['report-agent', 'report-direct', 'report-loser', 'report-master', 'report-quiet', 'report-winner']);
    const underAgent = await read(`?agent_id=${Number(agent.id)}&played_only=1`);
    assert.deepEqual(underAgent.accounts.map((entry) => entry.username).sort(), ['report-loser', 'report-winner']);
    assert.deepEqual((await read('?search=report-winner')).accounts.map((entry) => entry.username), ['report-winner']);
    const quietWindow = await read('?from=2000-01-01&to=2000-01-02');
    assert.equal(quietWindow.totals.net, 0);
    assert.equal(quietWindow.accounts.find((entry) => entry.username === 'report-winner').balance, 7500);

    // Totals, and which side of the table the players are on.
    assert.equal(underAgent.totals.net, 1000);
    assert.equal(underAgent.totals.players_ahead, 1);
    assert.equal(underAgent.totals.players_behind, 1);
    assert.equal(underAgent.totals.accounts, 2);

    // Each upline reads its own tree only; a bettor has no report at all.
    const asMaster = await read('?played_only=1', master);
    assert.deepEqual(asMaster.accounts.map((entry) => entry.username).sort(), ['report-direct', 'report-loser', 'report-winner']);
    assert.ok(!asMaster.accounts.some((entry) => entry.username === 'report-outsider'));
    assert.deepEqual((await read('?played_only=1', agent)).accounts.map((entry) => entry.username).sort(), ['report-loser', 'report-winner']);

    // Only what sits below the reader: a master reads its agents and their users, an agent its own
    // users, and neither reads its own account as a row of the report.
    assert.deepEqual((await read('', master)).accounts.map((entry) => entry.username).sort(),
      ['report-agent', 'report-direct', 'report-loser', 'report-quiet', 'report-winner']);
    assert.deepEqual((await read('', agent)).accounts.map((entry) => entry.username).sort(),
      ['report-loser', 'report-quiet', 'report-winner']);
    assert.equal((await read('', master)).totals.masters, 0);
    assert.equal((await read('', agent)).totals.agents, 0);
    // An agent has no agents under it, so asking for them answers with nothing rather than itself.
    assert.deepEqual((await read('?role=agent', agent)).accounts, []);
    assert.equal(await status('', winner), 403);
    assert.equal(await status('?from=nope', admin), 400);
    const transfers = async (who, query = '') => {
      const response = await fetch(`${base}/transfers${query}`, { headers: { authorization: `Bearer ${signToken(who)}` } });
      return { status: response.status, body: await response.json() };
    };
    for (const who of [admin, master, agent]) {
      const result = await transfers(who, `?user_id=${winner.id}`);
      assert.equal(result.status, 200);
      assert.equal(result.body.transfers.length, 1);
      assert.equal(result.body.transfers[0].points, 5000);
      assert.equal(result.body.transfers[0].balance_after, 5000);
    }
    assert.deepEqual((await transfers(outsider, `?user_id=${winner.id}`)).body.transfers, []);
    assert.equal((await transfers(winner)).status, 403);
    assert.deepEqual((await transfers(agent, '?from=2000-01-01&to=2000-01-02')).body.transfers, []);
  } finally { await new Promise((resolve) => server.close(resolve)); }
});

// Points go back to money at the rate they were bought at, less the fee the admin sets. The player
// is told that fee in the game room before they confirm; here it is only taken off what they get.
test('cashing points out credits the lottery wallet less the fee', async () => {
  const user = await one(db, "INSERT INTO users(username,password_hash,role,name,balance) VALUES ('cashout-player','x','user','player',0) RETURNING id,role");
  const admin = await one(db, "INSERT INTO users(username,password_hash,role,name) VALUES ('cashout-admin','x','admin','admin') RETURNING id,role");
  await db.execute({ sql: 'INSERT INTO game_point_wallets(user_id,balance) VALUES (?,?)', args: [Number(user.id), 1000] });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const headers = (who) => ({ authorization: `Bearer ${signToken(who)}`, 'content-type': 'application/json' });
  const post = (path, who, body) => fetch(`${base}${path}`, { method: 'POST', headers: headers(who), body: JSON.stringify(body) });
  try {
    // The wallet says what cashing out costs, so the room can show it before asking.
    const wallet = await (await fetch(`${base}/game-wallet`, { headers: headers(user) })).json();
    assert.equal(wallet.cashout_fee_percent, 5);
    assert.equal(wallet.currency_per_point, 100);

    // 400 points = 40,000 Ks gross; 5% = 2,000 kept, 38,000 into the wallet.
    const out = await post('/game-wallet/cashout', user, { points: 400, request_id: 'cashout_request_000001' });
    assert.equal(out.status, 200);
    const body = await out.json();
    assert.deepEqual(
      { points: body.points, gross: body.gross, fee: body.fee, credited: body.credited, balance: body.balance, wallet: body.wallet_balance, percent: body.fee_percent },
      { points: 400, gross: 40000, fee: 2000, credited: 38000, balance: 600, wallet: 38000, percent: 5 });
    assert.equal(Number((await one(db, 'SELECT balance FROM users WHERE id = ?', [Number(user.id)])).balance), 38000);
    assert.equal(Number((await one(db, 'SELECT balance FROM game_point_wallets WHERE user_id = ?', [Number(user.id)])).balance), 600);

    // The same request id answers the same way instead of cashing out twice.
    const replay = await (await post('/game-wallet/cashout', user, { points: 400, request_id: 'cashout_request_000001' })).json();
    assert.equal(replay.replay, true);
    assert.equal(Number((await one(db, 'SELECT balance FROM game_point_wallets WHERE user_id = ?', [Number(user.id)])).balance), 600);

    assert.equal((await post('/game-wallet/cashout', user, { points: 700, request_id: 'cashout_request_000002' })).status, 400); // more than is held
    assert.equal((await post('/game-wallet/cashout', user, { points: 0, request_id: 'cashout_request_000003' })).status, 400);
    assert.equal((await post('/game-wallet/cashout', user, { points: 10, request_id: 'short' })).status, 400);
    assert.equal((await post('/game-wallet/cashout', admin, { points: 10, request_id: 'cashout_request_000004' })).status, 403);

    // The admin's price list: room rent by the hour and this very fee.
    assert.equal((await fetch(`${base}/shan/room-settings`, { headers: headers(user) })).status, 403);
    const put = await fetch(`${base}/shan/room-settings`, { method: 'PUT', headers: headers(admin),
      body: JSON.stringify({ hour_price: 500, max_hours: 3, cashout_fee_percent: 10 }) });
    assert.equal(put.status, 200);
    const terms = await put.json();
    assert.equal(terms.hour_price, 500);
    assert.equal(terms.max_hours, 3);
    assert.equal(terms.cashout_fee_percent, 10);
    assert.deepEqual(terms.options, [{ hours: 1, points: 500 }, { hours: 2, points: 1000 }, { hours: 3, points: 1500 }]);
    assert.equal((await fetch(`${base}/shan/room-settings`, { headers: headers(admin) })).status, 200);
    assert.equal((await fetch(`${base}/shan/features`, { headers: headers(user) }).then((r) => r.json())).room_rent.hour_price, 500);

    // The new fee is the one taken from here on.
    const dearer = await (await post('/game-wallet/cashout', user, { points: 100, request_id: 'cashout_request_000005' })).json();
    assert.equal(dearer.fee_percent, 10);
    assert.equal(dearer.fee, 1000);
    assert.equal(dearer.credited, 9000);
    await fetch(`${base}/shan/room-settings`, { method: 'PUT', headers: headers(admin),
      body: JSON.stringify({ hour_price: 0, max_hours: 6, cashout_fee_percent: 5 }) });
  } finally { await new Promise((resolve) => server.close(resolve)); }
});
