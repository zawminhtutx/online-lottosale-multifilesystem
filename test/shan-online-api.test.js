import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { applyLateUserColumns } from './helpers/late-user-columns.js';

const directory = mkdtempSync(join(tmpdir(), 'shan-online-api-'));
process.env.TURSO_DATABASE_URL = pathToFileURL(join(directory, 'online.db')).href;
delete process.env.TURSO_AUTH_TOKEN;
delete process.env.SHAN_LOCAL_GAME;
delete process.env.SHAN_ONLINE_GAME;
process.env.JWT_SECRET = 'isolated-online-api-test-secret';
const { db, withTransaction } = await import('../src/db.js');
const { app } = await import('../src/app.js');
const { signToken } = await import('../src/auth.js');
const { moveShanHouseFunds } = await import('../src/services/shan-house-wallet.js');
const { reconcileLocalBotClock } = await import('../src/services/shan-local-clock.js');
const { reconcileLocalPlayerDisconnects } = await import('../src/services/shan-local-recovery.js');
const { renewShanPresence } = await import('../src/services/shan-online-presence.js');
const { openNextHand } = await import('../src/services/shan-hands.js');
let server, base, first, second, admin, firstId, secondId, adminId;
before(async () => {
  for (const path of ['../db/schema.sql', '../db/seed.sql', '../db/migrations/030_shan_rooms.sql', '../db/migrations/031_shan_game_state.sql', '../db/migrations/032_shan_house_wallet.sql', '../db/migrations/033_shan_presence.sql', '../db/migrations/034_game_points.sql', '../db/migrations/035_shan_minimum_points.sql', '../db/migrations/038_shan_room_time.sql']) {
    await db.executeMultiple(readFileSync(new URL(path, import.meta.url), 'utf8'));
  }
  await applyLateUserColumns(db);
  const users = [];
  for (const [username, role] of [['online-first', 'user'], ['online-second', 'user'], ['online-admin', 'admin']]) {
    const row = (await db.execute({ sql: "INSERT INTO users(username, password_hash, role, name, balance) VALUES (?, 'unused', ?, ?, 20000) RETURNING id, role", args: [username, role, username] })).rows[0];
    users.push(row);
  }
  [firstId, secondId, adminId] = users.map((row) => Number(row.id));
  for (const userId of [firstId, secondId]) await db.execute({ sql: 'INSERT INTO game_point_wallets(user_id,balance) VALUES (?,100000)', args: [userId] });
  await db.execute({ sql: "INSERT INTO settings(key,value) VALUES ('shan_bot_settings',?)", args: [JSON.stringify({ bankroll: 30000, mode: 'auto', stand_at: 5, catch_enabled: true })] });
  [first, second] = users.map(signToken);
  admin = signToken(users[2]);
  await withTransaction((tx) => moveShanHouseFunds(tx, { requestId: 'online_api_funding_0001', type: 'deposit', amount: 60000, actorId: adminId, note: 'isolated test' }));
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
  try { rmSync(directory, { recursive: true, force: true }); } catch {}
});
async function request(method, path, token, body) {
  const r = await fetch(base + path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, body: await r.json() };
}

test('only admin can enable game mode globally when prerequisites are ready', async () => {
  assert.equal((await request('POST', '/api/shan/game-mode/enable', first, {})).status, 403);
  assert.equal((await request('GET', '/api/shan/game-mode', admin)).body.enabled, false);
  await db.execute("UPDATE settings SET value = '32' WHERE key = 'schema_version'");
  assert.equal((await request('POST', '/api/shan/game-mode/enable', admin, {})).status, 400);
  await db.execute("UPDATE settings SET value = '35' WHERE key = 'schema_version'");
  assert.equal((await request('POST', '/api/shan/game-mode/enable', admin, {})).body.enabled, true);
  assert.equal((await request('GET', '/api/shan/features', first)).body.online_public_room, true);
  await db.execute("DELETE FROM settings WHERE key = 'shan_online_game_enabled'");
});

test('online public room is disabled by default and opt-in uses a funded bot and timer', async () => {
  assert.equal((await request('GET', '/api/shan/features', first)).body.online_public_room, false);
  assert.equal((await request('POST', '/api/shan/public-room/join', first, {})).status, 404);
  assert.equal((await request('POST', '/api/shan/rooms', first, {})).status, 404);
  assert.equal((await request('GET', '/api/shan/rooms/999/game', first)).status, 404);
  process.env.SHAN_ONLINE_GAME = '1';
  await db.execute("UPDATE settings SET value = '32' WHERE key = 'schema_version'");
  assert.equal((await request('GET', '/api/shan/features', first)).body.online_public_room, false);
  assert.equal((await request('POST', '/api/shan/public-room/join', first, {})).status, 404);
  await db.execute("UPDATE settings SET value = '35' WHERE key = 'schema_version'");
  assert.equal((await request('GET', '/api/shan/features', first)).body.online_public_room, true);
  const room = await request('POST', '/api/shan/public-room/join', first, {});
  assert.equal(room.status, 200);
  assert.equal((await request('POST', '/api/shan/public-room/join', second, {})).body.id, room.body.id);
  let game = (await request('GET', `/api/shan/rooms/${room.body.id}/game`, first)).body;
  assert.equal(game.turn.banker_is_bot, true);
  assert.equal(Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id = 1')).rows[0].balance), 30000);
  assert.equal((await request('POST', `/api/shan/hands/${game.hand.id}/bets`, first, { stake: 3000, request_id: 'online_api_bet_request_01' })).status, 200);
  game = (await request('GET', `/api/shan/rooms/${room.body.id}/game`, first)).body;
  assert.equal(game.hand.status, 'betting');
  assert.ok(game.hand.auto_deal_at > Date.now());
  const firstAt = Date.parse(`${(await db.execute({ sql: 'SELECT created_at FROM shan_bets WHERE hand_id = ?', args: [game.hand.id] })).rows[0].created_at.replace(' ', 'T')}Z`);
  await reconcileLocalBotClock(firstAt + 30000, firstAt, 'shan_online_public_room');
  const status = (await db.execute({ sql: 'SELECT status FROM shan_hands WHERE id = ?', args: [game.hand.id] })).rows[0].status;
  assert.ok(['playing', 'settled'].includes(status));
});

test('shared presence recheck prevents premature player auto-action and reconnect resets grace', async () => {
  const roomId = Number((await db.execute("SELECT value FROM settings WHERE key = 'shan_online_public_room'")).rows[0].value);
  let row = (await db.execute({ sql: `SELECT h.id, h.status, h.turn_id FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id WHERE t.room_id = ? ORDER BY h.id DESC LIMIT 1`, args: [roomId] })).rows[0];
  let handId = Number(row.id);
  if (row.status === 'settled') {
    const hand = await withTransaction((tx) => openNextHand(tx, Number(row.turn_id)));
    handId = Number(hand.id);
    assert.equal((await request('POST', `/api/shan/hands/${handId}/bets`, first, { stake: 3000, request_id: 'online_api_recovery_bet_01' })).status, 200);
  }
  // Fix a deterministic playing state so recovery behavior does not depend on shuffle.
  const cards = { deck: [{ rank: 'K', suit: 'diamonds' }], banker: [{ rank: '4', suit: 'spades' }, { rank: '3', suit: 'clubs' }],
    players: [{ userId: firstId, cards: [{ rank: '4', suit: 'clubs' }, { rank: '3', suit: 'diamonds' }], stood: false }] };
  await db.execute({ sql: "UPDATE shan_hands SET status = 'playing', private_state = ? WHERE id = ?", args: [JSON.stringify(cards), handId] });
  const t = Date.now();
  await renewShanPresence(db, `room:${roomId}:${firstId}`, firstId, t + 60000);
  await reconcileLocalPlayerDisconnects([], t, { sharedPresence: true, publicOnly: true });
  assert.equal((await db.execute("SELECT COUNT(*) AS n FROM settings WHERE key GLOB 'shan_player_disconnect:*'")).rows[0].n, 0);
  await db.execute({ sql: 'DELETE FROM shan_presence_sessions WHERE user_id = ?', args: [firstId] });
  await reconcileLocalPlayerDisconnects([], t + 1, { sharedPresence: true, publicOnly: true });
  await renewShanPresence(db, `room:${roomId}:${firstId}`, firstId, t + 300000);
  await reconcileLocalPlayerDisconnects([], t + 180001, { sharedPresence: true, publicOnly: true });
  row = (await db.execute({ sql: 'SELECT private_state FROM shan_hands WHERE id = ?', args: [handId] })).rows[0];
  assert.equal(JSON.parse(row.private_state).players[0].stood, false);
  await db.execute({ sql: 'DELETE FROM shan_presence_sessions WHERE user_id = ?', args: [firstId] });
  await reconcileLocalPlayerDisconnects([], t + 200000, { sharedPresence: true, publicOnly: true });
  await reconcileLocalPlayerDisconnects([], t + 380000, { sharedPresence: true, publicOnly: true });
  row = (await db.execute({ sql: 'SELECT status FROM shan_hands WHERE id = ?', args: [handId] })).rows[0];
  assert.equal(row.status, 'settled');
});

test('online public human banker plays against a house-funded bot player', async () => {
  const roomId = Number((await db.execute({ sql: 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', args: [secondId] })).rows[0].id);
  await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [roomId, secondId] });
  await db.execute({ sql: "UPDATE settings SET value = ? WHERE key = 'shan_online_public_room'", args: [String(roomId)] });
  const beforeBalance = Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id = 1')).rows[0].balance);
  const turn = await request('POST', `/api/shan/rooms/${roomId}/banker`, second, { bankroll: 5000, accept_rules: true });
  assert.equal(turn.status, 201);
  let game = (await request('GET', `/api/shan/rooms/${roomId}/game`, second)).body;
  assert.equal(game.hand.status, 'betting');
  assert.equal(game.hand.bets.length, 1);
  assert.equal(game.hand.bets[0].is_bot, true);
  assert.equal(Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id = 1')).rows[0].balance), beforeBalance - 1500);
  assert.equal((await request('POST', `/api/shan/hands/${game.hand.id}/deal`, second, {})).status, 200);
  game = (await request('GET', `/api/shan/rooms/${roomId}/game`, second)).body;
  const ranks = game.hand.own_cards.map((card) => card.rank);
  if (ranks.includes('A') && ranks.includes('9')) assert.equal((await request('POST', `/api/shan/hands/${game.hand.id}/banker-draw`, second, {})).status, 200);
  const finished = await request('POST', `/api/shan/hands/${game.hand.id}/finish`, second, {});
  assert.equal(finished.status, 200);
  const botId = Number((await db.execute("SELECT value FROM settings WHERE key = 'shan_local_funded_bot_player_id'")).rows[0].value);
  assert.equal(Number((await db.execute({ sql: 'SELECT balance FROM users WHERE id = ?', args: [botId] })).rows[0].balance), 0);
});

test('a player-created room starts a funded bot and accepts invitations', async () => {
  await withTransaction((tx) => moveShanHouseFunds(tx, { requestId: 'online_private_funding_01', type: 'deposit', amount: 10000, actorId: adminId, note: 'private room test' }));
  const room = await request('POST', '/api/shan/rooms', first, { name: 'Friends room' });
  assert.equal(room.status, 201);
  assert.equal(room.body.name, 'Friends room');
  assert.equal((await request('GET', '/api/shan/rooms', first)).body.find((r) => r.id === room.body.id).name, 'Friends room');
  let game = (await request('GET', `/api/shan/rooms/${room.body.id}/game`, first)).body;
  assert.equal(game.turn.banker_is_bot, true);
  const invite = await request('POST', `/api/shan/rooms/${room.body.id}/invites`, first, { user_id: secondId });
  assert.equal(invite.status, 201);
  assert.equal((await request('POST', `/api/shan/invites/${invite.body.id}/respond`, second, { accept: true })).status, 200);
  assert.equal((await request('POST', `/api/shan/rooms/${room.body.id}/close`, first, {})).status, 400);
  assert.equal((await request('POST', `/api/shan/rooms/${room.body.id}/close`, second, {})).status, 404);
  assert.equal((await request('POST', `/api/shan/hands/${game.hand.id}/bets`, first, { stake: 3000, request_id: 'online_private_bet_first_01' })).status, 200);
  assert.equal((await request('POST', `/api/shan/hands/${game.hand.id}/bets`, second, { stake: 3000, request_id: 'online_private_bet_second_01' })).status, 200);
  const betAt = (await db.execute({ sql: 'SELECT MIN(created_at) AS at FROM shan_bets WHERE hand_id = ?', args: [game.hand.id] })).rows[0].at;
  const start = Date.parse(`${betAt.replace(' ', 'T')}Z`);
  await reconcileLocalBotClock(start + 30000, start, null);
  for (const token of [first, second]) {
    game = (await request('GET', `/api/shan/rooms/${room.body.id}/game`, token)).body;
    if (game.hand?.status !== 'playing') break;
    const actions = game.hand.available_actions;
    const action = actions.includes('stand') ? 'stand' : actions.includes('draw') ? 'draw' : null;
    if (action) assert.equal((await request('POST', `/api/shan/hands/${game.hand.id}/${action}`, token, {})).status, 200);
    await reconcileLocalBotClock(Date.now() + 4000, Date.now(), null);
  }
  game = (await request('GET', `/api/shan/rooms/${room.body.id}/game`, first)).body;
  assert.equal(game.hand.status, 'settled');
  const settledHandId = game.hand.id;
  await db.execute({ sql: 'UPDATE shan_banker_turns SET remaining_bankroll = initial_bankroll WHERE id = ?', args: [game.turn.id] });
  const nextAt = Date.now() + 36000;
  await reconcileLocalBotClock(nextAt, nextAt - 36000, null);
  game = (await request('GET', `/api/shan/rooms/${room.body.id}/game`, first)).body;
  assert.equal(game.hand.status, 'betting');
  assert.notEqual(game.hand.id, settledHandId);
});

test('closing an empty private room releases the bot bankroll once', async () => {
  await withTransaction((tx) => moveShanHouseFunds(tx, { requestId: 'online_empty_funding_001', type: 'deposit', amount: 30000, actorId: adminId, note: 'empty room test' }));
  const beforeBalance = Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id = 1')).rows[0].balance);
  const room = await request('POST', '/api/shan/rooms', first, {});
  assert.equal(room.status, 201);
  const turn = (await request('GET', `/api/shan/rooms/${room.body.id}/game`, first)).body.turn;
  assert.equal(turn.banker_is_bot, true);
  assert.equal((await request('POST', `/api/shan/rooms/${room.body.id}/close`, first, {})).status, 200);
  assert.equal(Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id = 1')).rows[0].balance), beforeBalance);
  const stored = (await db.execute({ sql: 'SELECT status, hands_played FROM shan_banker_turns WHERE id = ?', args: [turn.id] })).rows[0];
  assert.equal(stored.status, 'finished');
  assert.equal(Number(stored.hands_played), 0);
  assert.equal((await request('POST', `/api/shan/rooms/${room.body.id}/leave`, first, {})).status, 404);
});

test('solo bet remains visible before bot deals', async () => {
  await withTransaction((tx) => moveShanHouseFunds(tx, { requestId: 'solo_chip_delay_funding_01', type: 'deposit', amount: 30000, actorId: adminId, note: 'solo deal delay test' }));
  const room = await request('POST', '/api/shan/rooms', first, {});
  const game = (await request('GET', `/api/shan/rooms/${room.body.id}/game`, first)).body;
  assert.equal((await request('POST', `/api/shan/hands/${game.hand.id}/bets`, first, { stake: 3000, request_id: 'solo_chip_delay_bet_0001' })).status, 200);
  const bet = (await db.execute({ sql: 'SELECT created_at FROM shan_bets WHERE hand_id = ?', args: [game.hand.id] })).rows[0];
  const at = Date.parse(`${bet.created_at.replace(' ', 'T')}Z`);
  await reconcileLocalBotClock(at + 2999, at, null);
  assert.equal((await request('GET', `/api/shan/rooms/${room.body.id}/game`, first)).body.hand.status, 'betting');
  await reconcileLocalBotClock(at + 3000, at, null);
  assert.notEqual((await request('GET', `/api/shan/rooms/${room.body.id}/game`, first)).body.hand.status, 'betting');
});

// Game mode is a switch, not a one-way door: the admin can shut it again. Shutting it takes the
// game routes and the clock away, so a hand still in play — or a stake still held — refuses it.
// This suite holds the game open through SHAN_ONLINE_GAME; the switch only decides without it, so
// the test puts that aside (and says so through forced_on) and gives it back afterwards.
test('the admin can switch game mode off, but not out from under a live hand', async () => {
  const forced = process.env.SHAN_ONLINE_GAME;
  assert.equal((await request('GET', '/api/shan/game-mode', admin)).body.forced_on, forced === '1');
  delete process.env.SHAN_ONLINE_GAME;
  const state = async () => (await request('GET', '/api/shan/game-mode', admin)).body;
  try {
    await db.execute("INSERT OR REPLACE INTO settings(key, value) VALUES ('shan_online_game_enabled', '1')");
    const open = await state();
    assert.equal(open.enabled, true);
    assert.equal(open.forced_on, false);
    const room = (await request('POST', '/api/shan/public-room/join', first, {})).body.id;
    assert.ok(room);

    // A hand of this room with a stake still held on it: the switch must not pull the floor away.
    const turn = (await db.execute("SELECT id FROM shan_banker_turns WHERE status = 'active' ORDER BY id DESC LIMIT 1")).rows[0];
    assert.ok(turn, 'the public room should have a banker turn');
    const hand = (await db.execute({ sql: 'SELECT id FROM shan_hands WHERE turn_id = ? ORDER BY hand_number DESC LIMIT 1', args: [turn.id] })).rows[0];
    assert.ok(hand, 'the banker turn should have a hand');
    await db.execute({ sql: "UPDATE shan_hands SET status = 'betting', settled_at = NULL WHERE id = ?", args: [hand.id] });
    await db.execute({ sql: "INSERT OR REPLACE INTO shan_bets(hand_id, user_id, request_id, stake, reserved, status) VALUES (?, ?, 'game_mode_busy_bet_0001', 100, 300, 'held')", args: [hand.id, firstId] });
    assert.equal((await state()).busy, true);
    const refused = await request('POST', '/api/shan/game-mode/disable', admin, {});
    assert.equal(refused.status, 400);
    assert.match(refused.body.error, /ပြီးဆုံး/);
    assert.equal((await state()).enabled, true);

    // Once every stake is settled it closes, and the game's rooms go with it.
    await db.execute("UPDATE shan_bets SET status = 'refunded' WHERE status = 'held'");
    await db.execute("UPDATE shan_hands SET status = 'settled', settled_at = datetime('now') WHERE status <> 'settled'");
    assert.equal((await state()).busy, false);
    const shut = await request('POST', '/api/shan/game-mode/disable', admin, {});
    assert.equal(shut.status, 200, JSON.stringify(shut.body));
    assert.equal((await state()).enabled, false);
    assert.equal((await request('GET', `/api/shan/rooms/${room}`, first)).status, 404);
    assert.equal((await request('POST', '/api/shan/public-room/join', first, {})).status, 404);
    assert.equal((await request('POST', '/api/shan/game-mode/disable', first, {})).status, 403);

    // And it opens again, with the game where it was left.
    await db.execute("INSERT OR REPLACE INTO settings(key, value) VALUES ('shan_online_game_enabled', '1')");
    assert.equal((await state()).enabled, true);
    assert.equal((await request('GET', `/api/shan/rooms/${room}`, first)).status, 200);
  } finally {
    // Put the suite back as it was: the environment holds the game open for the other tests.
    await db.execute("DELETE FROM settings WHERE key = 'shan_online_game_enabled'");
    if (forced !== undefined) process.env.SHAN_ONLINE_GAME = forced;
  }
});
