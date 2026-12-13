import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { enablePointFixture } from './helpers/shan-point-fixture.js';
import { applyLateUserColumns } from './helpers/late-user-columns.js';

const directory = mkdtempSync(join(tmpdir(), 'shan-api-test-'));
process.env.TURSO_DATABASE_URL = pathToFileURL(join(directory, 'test.db')).href;
delete process.env.TURSO_AUTH_TOKEN;
process.env.JWT_SECRET = 'local-test-secret';
process.env.SHAN_LOCAL_GAME = '1';
const { db } = await import('../src/db.js');
const { app } = await import('../src/app.js');
const { signToken } = await import('../src/auth.js');
const { withTransaction } = await import('../src/db.js');
const { holdBet } = await import('../src/services/shan-bets.js');
const { settleHeldBet } = await import('../src/services/shan-payouts.js');
const { startHumanBanker, finishHumanBanker, startTestBotBanker, topUpBankerBankroll } = await import('../src/services/shan-banker.js');
const { nextBanker } = await import('../src/services/shan-rotation.js');
const { bankerDraw, catchPlayer, dealHand, finishHand, playerDraw, playerStand } = await import('../src/services/shan-deal.js');
const { advanceBotIfReady, runBotStep } = await import('../src/services/shan-bot-turn.js');
const { openNextHand } = await import('../src/services/shan-hands.js');
const { startNextLocalBot } = await import('../src/services/shan-local-rotation.js');
const { createPublicRoom, joinPublicRoom, listPublicRooms, updatePublicRoom } = await import('../src/services/shan-public-rooms.js');
const { reconcileLocalDisconnects, resetLocalRecoveryGrace } = await import('../src/services/shan-local-recovery.js');
const { reconcileLocalBotClock } = await import('../src/services/shan-local-clock.js');
const { renewShanRoomTime } = await import('../src/services/shan-room-time.js');
let server, base, first, second, outsider, admin;

test('a seated player can renew a private room once without double charging', async () => {
  const ids = (await db.execute("SELECT id FROM users WHERE username IN ('first','second') ORDER BY id")).rows.map((r) => Number(r.id));
  const [owner, payer] = ids;
  const expires = '2099-01-01 00:00:00';
  const room = Number((await db.execute({ sql: "INSERT INTO shan_rooms(owner_id,kind,expires_at,paid_hours,paid_points) VALUES (?,'private',?,1,10) RETURNING id", args: [owner, expires] })).rows[0].id);
  await db.execute({ sql: 'INSERT INTO shan_room_members(room_id,user_id) VALUES (?,?)', args: [room, payer] });
  await db.execute("INSERT OR REPLACE INTO settings(key,value) VALUES ('shan_room_hour_price','10')");
  await db.execute({ sql: 'UPDATE game_point_wallets SET balance=100 WHERE user_id=?', args: [payer] });
  await assert.rejects(withTransaction((tx) => renewShanRoomTime(tx, { userId: owner, roomId: room, hours: 1, expectedExpiresAt: expires, expectedPrice: 10 })), /private room/);
  await assert.rejects(withTransaction((tx) => renewShanRoomTime(tx, { userId: payer, roomId: room, hours: 1, expectedExpiresAt: expires, expectedPrice: 9 })), /ပြောင်းလဲ/);
  const renew = () => withTransaction((tx) => renewShanRoomTime(tx, { userId: payer, roomId: room, hours: 2, expectedExpiresAt: expires, expectedPrice: 10 }));
  assert.equal((await renew()).points, 20);
  await assert.rejects(renew(), /ဆက်ယူပြီး/);
  assert.equal(Number((await db.execute({ sql: 'SELECT balance FROM game_point_wallets WHERE user_id=?', args: [payer] })).rows[0].balance), 80);
  await db.execute({ sql: "UPDATE shan_rooms SET status='closed' WHERE id=?", args: [room] });
  await db.execute("UPDATE settings SET value='0' WHERE key='shan_room_hour_price'");
});

before(async () => {
  for (const path of ['../db/schema.sql', '../db/seed.sql', '../db/migrations/030_shan_rooms.sql', '../db/migrations/031_shan_game_state.sql', '../db/migrations/038_shan_room_time.sql', '../db/migrations/039_shan_room_kinds.sql']) {
    await db.executeMultiple(readFileSync(new URL(path, import.meta.url), 'utf8'));
  }
  await applyLateUserColumns(db);
  await db.execute('ALTER TABLE users ADD COLUMN dealer INTEGER NOT NULL DEFAULT 0');
  await enablePointFixture(db);
  // After the point fixture: migration 035 in it rebuilds shan_banker_turns by `SELECT *`,
  // so the turn's top-up column is added once that rebuild is behind us.
  for (const late of ['040_shan_banker_topup.sql', '041_shan_room_banker_mode.sql']) {
    await db.executeMultiple(readFileSync(new URL(`../db/migrations/${late}`, import.meta.url), 'utf8'));
  }
  const users = [];
  for (const name of ['first', 'second', 'outsider']) {
    const result = await db.execute({ sql: `INSERT INTO users(username, password_hash, role, name) VALUES (?, 'unused', 'user', ?) RETURNING id, role`, args: [name, name] });
    users.push(signToken(result.rows[0]));
  }
  [first, second, outsider] = users;
  const adminRow = await db.execute("INSERT INTO users(username, password_hash, role, name) VALUES ('test-admin', 'unused', 'admin', 'Admin') RETURNING id, role");
  admin = signToken(adminRow.rows[0]);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  base = `http://127.0.0.1:${server.address().port}`;
});

test('game state migration creates protected round tables', async () => {
  const result = await db.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('shan_banker_turns', 'shan_hands', 'shan_bets')");
  assert.equal(result.rows.length, 3);
  // The last migration this suite's fixture applies is the room's banker mode (041), so that is
  // the version it records; the number moving is how fixture drift shows itself.
  const version = await db.execute("SELECT value FROM settings WHERE key = 'schema_version'");
  assert.equal(Number(version.rows[0].value), 41);
  const topup = await db.execute("SELECT COUNT(*) AS n FROM pragma_table_info('shan_banker_turns') WHERE name = 'topped_up'");
  assert.equal(Number(topup.rows[0].n), 1);
});

test('admin can close a player Shan room and remove it from the room list while retaining its ledger', async () => {
  const owner = Number((await db.execute("SELECT id FROM users WHERE username='first'")).rows[0].id);
  await db.execute({ sql: 'UPDATE game_point_wallets SET balance=10000 WHERE user_id=?', args: [owner] });
  const room = Number((await db.execute({ sql: "INSERT INTO shan_rooms(owner_id,kind) VALUES (?,'private') RETURNING id", args: [owner] })).rows[0].id);
  await db.execute({ sql: 'INSERT INTO shan_room_members(room_id,user_id) VALUES (?,?)', args: [room, owner] });
  const turn = await withTransaction(tx => startHumanBanker(tx, { roomId: room, userId: owner, bankroll: 1000 }));
  const hand = await withTransaction(tx => openNextHand(tx, Number(turn.id)));
  assert.equal((await request('POST', `/api/shan/rooms-admin/${room}/close`, first, {})).status, 403);
  const list = await request('GET', '/api/shan/rooms-admin', admin);
  assert.ok(list.body.some(entry => Number(entry.id) === room && entry.is_public === 0));
  await db.execute({ sql: "UPDATE shan_hands SET status='playing' WHERE id=?", args: [hand.id] });
  assert.equal((await request('POST', `/api/shan/rooms-admin/${room}/close`, admin, {})).status, 400);
  assert.equal((await db.execute({ sql: 'SELECT status FROM shan_rooms WHERE id=?', args: [room] })).rows[0].status, 'open');
  await db.execute({ sql: "UPDATE shan_hands SET status='betting' WHERE id=?", args: [hand.id] });
  assert.equal((await request('POST', `/api/shan/rooms-admin/${room}/close`, admin, {})).status, 200);
  assert.equal(Number((await db.execute({ sql: 'SELECT balance FROM game_point_wallets WHERE user_id=?', args: [owner] })).rows[0].balance), 10000);
  assert.ok((await request('GET', '/api/admin-game-rooms/shan/closed', admin)).body.some(entry => Number(entry.id) === room));
  assert.equal((await request('DELETE', `/api/admin-game-rooms/shan/${room}`, admin)).status, 200);
  assert.equal((await request('GET', '/api/admin-game-rooms/shan/closed', admin)).body.some(entry => Number(entry.id) === room), false);
  assert.equal((await db.execute({ sql: 'SELECT status FROM shan_banker_turns WHERE id=?', args: [turn.id] })).rows[0].status, 'finished');
  assert.ok(Number((await db.execute({ sql: "SELECT COUNT(*) AS n FROM game_point_transactions WHERE user_id=? AND note LIKE ?", args: [owner, `%Shan%${room}%`] })).rows[0].n) > 0);
});

test('solo private banker can leave and gets bankroll refunded', async () => {
  const owner = Number((await db.execute("SELECT id FROM users WHERE username='first'")).rows[0].id);
  const guest = Number((await db.execute("SELECT id FROM users WHERE username='second'")).rows[0].id);
  await db.execute({ sql: 'UPDATE game_point_wallets SET balance=10000 WHERE user_id=?', args: [owner] });
  const room = Number((await db.execute({ sql: "INSERT INTO shan_rooms(owner_id,kind) VALUES (?,'private') RETURNING id", args: [owner] })).rows[0].id);
  await db.execute({ sql: 'INSERT INTO shan_room_members(room_id,user_id) VALUES (?,?)', args: [room, owner] });
  const turn = await withTransaction(tx => startHumanBanker(tx, { roomId: room, userId: owner, bankroll: 2000 }));
  assert.equal(Number((await db.execute({ sql: 'SELECT balance FROM game_point_wallets WHERE user_id=?', args: [owner] })).rows[0].balance), 8000);
  // Another player still seated: banker cannot leave.
  await db.execute({ sql: 'INSERT INTO shan_room_members(room_id,user_id) VALUES (?,?)', args: [room, guest] });
  assert.equal((await request('POST', `/api/shan/rooms/${room}/leave`, first, {})).status, 400);
  await db.execute({ sql: 'DELETE FROM shan_room_members WHERE room_id = ? AND user_id = ?', args: [room, guest] });
  // Alone: leave ends the turn and refunds bankroll (minus any profit fee; here unused so full return).
  assert.equal((await request('POST', `/api/shan/rooms/${room}/leave`, first, {})).status, 200);
  assert.equal((await db.execute({ sql: 'SELECT status FROM shan_banker_turns WHERE id=?', args: [turn.id] })).rows[0].status, 'finished');
  assert.equal(Number((await db.execute({ sql: 'SELECT balance FROM game_point_wallets WHERE user_id=?', args: [owner] })).rows[0].balance), 10000);
  assert.equal((await db.execute({ sql: 'SELECT user_id FROM shan_room_members WHERE room_id=?', args: [room] })).rows.length, 0);
});

test('local public room persists empty and starts a solo bot hand automatically', async () => {
  const user = Number((await db.execute("SELECT id FROM users WHERE username = 'first'")).rows[0].id);
  await db.execute({ sql: 'UPDATE users SET balance = 100000 WHERE id = ?', args: [user] });
  // This test jumps the clock half a minute at a time to watch the hands follow one another, which
  // would run through the betting window of a hand just opened and empty the seat for not staking
  // (shan-idle-bettors.js, covered in shan-online-api.test.js). Hold the window wide meanwhile.
  await db.execute("INSERT OR REPLACE INTO settings(key, value) VALUES ('shan_bet_seconds', '180')");
  const joined = await request('POST', '/api/shan/local/public-room/join', first, {});
  assert.equal(joined.status, 200);
  const room = joined.body.id;
  const again = await request('POST', '/api/shan/local/public-room/join', first, {});
  assert.equal(again.body.id, room);
  let game = (await request('GET', `/api/shan/rooms/${room}/game`, first)).body;
  assert.equal(game.turn.banker_is_bot, true);
  const hand = game.hand.id;
  const stake = game.turn.minimum_bet;
  assert.equal((await request('POST', `/api/shan/local/hands/${hand}/bets`, first, { stake, request_id: 'public_solo_test_bet_0001' })).status, 200);
  game = (await request('GET', `/api/shan/rooms/${room}/game`, first)).body;
  if (game.hand.id === hand && game.hand.status === 'playing') {
    assert.equal((await request('POST', `/api/shan/rooms/${room}/leave`, first, {})).status, 400);
    const action = game.hand.available_actions.includes('stand') ? 'stand' : 'draw';
    assert.equal((await request('POST', `/api/shan/local/hands/${hand}/${action}`, first, {})).status, 200);
  }
  await reconcileLocalBotClock(Date.now() + 4000, Date.now());
  await reconcileLocalBotClock(Date.now() + 30000, Date.now());
  game = (await request('GET', `/api/shan/rooms/${room}/game`, first)).body;
  assert.equal(game.hand.number, 2);
  assert.equal(game.last_result.hand_id, hand);
  assert.equal((await request('POST', `/api/shan/rooms/${room}/leave`, first, {})).status, 200);
  assert.equal((await db.execute({ sql: 'SELECT status FROM shan_rooms WHERE id = ?', args: [room] })).rows[0].status, 'open');
  assert.equal((await request('POST', '/api/shan/local/public-room/join', first, {})).body.id, room);
  // Simulate the last bot hand without waiting for four more random games.
  game = (await request('GET', `/api/shan/rooms/${room}/game`, first)).body;
  await db.execute({ sql: 'UPDATE shan_banker_turns SET hands_played = 4 WHERE id = ?', args: [game.turn.id] });
  const lastHand = game.hand.id;
  assert.equal((await request('POST', `/api/shan/local/hands/${lastHand}/bets`, first, { stake, request_id: 'public_last_bot_hand_0001' })).status, 200);
  game = (await request('GET', `/api/shan/rooms/${room}/game`, first)).body;
  if (game.hand?.id === lastHand && game.hand.status === 'playing') {
    const action = game.hand.available_actions.includes('stand') ? 'stand' : 'draw';
    assert.equal((await request('POST', `/api/shan/local/hands/${lastHand}/${action}`, first, {})).status, 200);
  }
  await reconcileLocalBotClock(Date.now() + 4000, Date.now());
  game = (await request('GET', `/api/shan/rooms/${room}/game`, first)).body;
  assert.equal(game.turn, null);
  assert.equal(game.next_banker.user_id, user);
  const fixedBankroll = (await request('GET', `/api/shan/rooms/${room}`, first)).body.banker_bankroll;
  assert.equal((await request('POST', `/api/shan/local/rooms/${room}/banker`, first, { bankroll: fixedBankroll, accept_rules: true })).status, 201);
  game = (await request('GET', `/api/shan/rooms/${room}/game`, first)).body;
  assert.equal(game.hand.bets.length, 1);
  assert.equal(game.hand.bets[0].is_bot, true);
  const humanHand = game.hand.id;
  assert.equal((await request('POST', `/api/shan/local/hands/${humanHand}/deal`, first, {})).status, 200);
  game = (await request('GET', `/api/shan/rooms/${room}/game`, first)).body;
  assert.equal(game.hand.players[0].is_bot, true);
  assert.equal(game.hand.players[0].stood, true);
  // Public table: banker on 0–3 must draw before finish (A+9 included).
  const bankerPts = game.hand.own_cards.reduce((sum, card) => sum + (card.rank === 'A' ? 1 :
    ['10', 'J', 'Q', 'K'].includes(card.rank) ? 0 : Number(card.rank)), 0) % 10;
  if (game.hand.banker_can_draw === true && bankerPts < 4) {
    assert.equal((await request('POST', `/api/shan/local/hands/${humanHand}/banker-draw`, first, {})).status, 200);
  }
  assert.equal((await request('POST', `/api/shan/local/hands/${humanHand}/finish`, first, {})).status, 200);
  await db.execute("DELETE FROM settings WHERE key = 'shan_bet_seconds'");
});

test('only admin can modify bot configuration', async () => {
  const settings = { bankroll: 50000, mode: 'manual', stand_at: 6, catch_enabled: false };
  assert.equal((await request('GET', '/api/shan/settings', first)).status, 403);
  assert.equal((await request('PUT', '/api/shan/settings', first, settings)).status, 403);
  assert.equal((await request('PUT', '/api/shan/settings', admin, { ...settings, bankroll: 49 })).status, 400);
  assert.equal((await request('PUT', '/api/shan/settings', admin, settings)).status, 200);
  // Who banks is no longer one switch here: it is each public room's own setting (migration 041).
  const feesAndRates = {
    minimum_bet_percent: 10, player_win_fee_percent: 5, banker_profit_fee_percent: 5,
    pair_times: 2, three_suit_times: 3, trips_times: 5,
  };
  assert.deepEqual((await request('GET', '/api/shan/settings', admin)).body, { ...settings, ...feesAndRates });
  await db.execute("UPDATE settings SET value = json_set(value, '$.banker_mode', 'rotation') WHERE key = 'shan_bot_settings'");
  assert.equal((await request('GET', '/api/shan/settings', admin)).status, 200);
  assert.equal((await request('PUT', '/api/shan/settings', admin, { ...settings, banker_mode: 'rotation' })).status, 400);
  assert.equal((await request('PUT', '/api/shan/settings', admin, settings)).status, 200);
  assert.equal(JSON.parse((await db.execute("SELECT value FROM settings WHERE key = 'shan_bot_settings'")).rows[0].value).banker_mode, 'rotation');
  assert.equal((await request('PUT', '/api/shan/settings', admin, { ...settings, mode: 'target' })).status, 400);
  assert.equal((await request('PUT', '/api/shan/settings', admin, { ...settings, draw_points: [8] })).status, 400);
  assert.equal((await request('PUT', '/api/shan/settings', admin, { ...settings, draw_points: [1, 1] })).status, 400);
  assert.equal((await request('PUT', '/api/shan/settings', admin, { ...settings, draw_points: [0, 2, 7] })).status, 200);
  assert.equal((await request('PUT', '/api/shan/settings', admin, { ...settings, mode: 'target', player_win_target: 61 })).status, 400);
  const targetSettings = { ...settings, mode: 'target', player_win_target: 60 };
  assert.equal((await request('PUT', '/api/shan/settings', first, targetSettings)).status, 403);
  assert.equal((await request('PUT', '/api/shan/settings', admin, targetSettings)).status, 200);
  assert.deepEqual((await request('GET', '/api/shan/settings', admin)).body, { ...targetSettings, ...feesAndRates });
  assert.equal((await request('PUT', '/api/shan/settings', admin, settings)).status, 200);
});

test('master and agent may play but only admin may change game settings', async () => {
  const players = [];
  for (const role of ['master', 'agent']) {
    const row = (await db.execute({ sql: `INSERT INTO users(username, password_hash, role, name, balance)
      VALUES (?, 'unused', ?, ?, 30000) RETURNING id, role`, args: [`shan-${role}`, role, role] })).rows[0];
    players.push({ id: Number(row.id), token: signToken(row) });
  }
  const [master, agent] = players;
  assert.equal((await request('GET', '/api/shan/settings', master.token)).status, 403);
  assert.equal((await request('GET', '/api/shan/settings', agent.token)).status, 403);
  assert.equal((await request('POST', '/api/shan/rooms', admin, {})).status, 403);
  const room = await request('POST', '/api/shan/rooms', master.token, {});
  assert.equal(room.status, 201);
  const invitation = await request('POST', `/api/shan/rooms/${room.body.id}/invites`, master.token, { user_id: agent.id });
  assert.equal(invitation.status, 201);
  assert.equal((await request('POST', `/api/shan/invites/${invitation.body.id}/respond`, agent.token, { accept: true })).status, 200);
  const started = await request('POST', `/api/shan/local/rooms/${room.body.id}/bot`, master.token, {});
  assert.equal(started.status, 201);
  const hand = started.body.hand.id;
  assert.equal((await request('POST', `/api/shan/local/hands/${hand}/bets`, agent.token, { stake: 50000, request_id: 'agent_bet_test_00001' })).status, 400);
  assert.equal((await request('POST', `/api/shan/local/hands/${hand}/bets`, agent.token, { stake: 5000, request_id: 'agent_bet_test_00002' })).status, 200);
  assert.equal((await request('GET', `/api/shan/rooms/${room.body.id}/game`, agent.token)).status, 200);
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
  try { rmSync(directory, { recursive: true, force: true }); } catch { /* SQLite may release later on Windows. */ }
});

async function request(method, path, token, body) {
  const response = await fetch(base + path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: response.status, body: await response.json() };
}

test('room membership requires acceptance by the invited account', async () => {
  const room = await request('POST', '/api/shan/rooms', first, { name: 'Test room' });
  assert.equal(room.status, 201);
  const user = await db.execute("SELECT id FROM users WHERE username = 'second'");
  const owner = await db.execute("SELECT id FROM users WHERE username = 'first'");
  const invite = await request('POST', `/api/shan/rooms/${room.body.id}/invites`, first, { user_id: Number(user.rows[0].id) });
  assert.equal(invite.status, 201);
  assert.deepEqual((await request('GET', '/api/shan/rooms', second)).body, []);
  assert.equal((await request('POST', `/api/shan/invites/${invite.body.id}/respond`, outsider, { accept: true })).status, 404);
  assert.equal((await request('POST', `/api/shan/invites/${invite.body.id}/respond`, second, { accept: true })).status, 200);
  assert.equal((await request('GET', '/api/shan/rooms', second)).body[0].id, room.body.id);
  assert.equal((await request('POST', `/api/shan/invites/${invite.body.id}/respond`, second, { accept: true })).status, 404);
  assert.equal((await request('GET', `/api/shan/rooms/${room.body.id}`, outsider)).status, 404);
  assert.equal((await request('GET', `/api/shan/rooms/${room.body.id}`, second)).body.members.length, 2);
  // Inviting is the room owner's: a guest cannot fill somebody else's table, and a player with no
  // room of their own has nobody to invite.
  const third = Number((await db.execute("SELECT id FROM users WHERE username = 'outsider'")).rows[0].id);
  const guestInvite = await request('POST', `/api/shan/rooms/${room.body.id}/invites`, second, { user_id: third });
  assert.equal(guestInvite.status, 400);
  assert.match(guestInvite.body.error, /ဖွင့်ထားသူ/);
  assert.equal((await request('POST', `/api/shan/rooms/${room.body.id}/invites`, first, { user_id: third })).status, 201);
  // The player who was asked sees the room itself, named, with who asked them: that row in their
  // Room list is the whole of the invitation, so both have to be on it.
  const asked = (await request('GET', '/api/shan/invites', outsider)).body
    .find((row) => row.room_id === room.body.id);
  assert.equal(asked.room_name, 'Test room');
  assert.equal(asked.inviter_username, 'first');
  assert.equal((await request('POST', `/api/shan/rooms/${room.body.id}/leave`, first, {})).status, 200);
  // The room stays the first player's while it is open — stepping out for a moment hands nobody
  // else their room, or the right to ask people to it.
  const remaining = await request('GET', `/api/shan/rooms/${room.body.id}`, second);
  assert.equal(remaining.body.members.length, 1);
  assert.equal(remaining.body.owner_id, Number(owner.rows[0].id));
  assert.equal(Boolean(remaining.body.joined), true);
  const guestAgain = await request('POST', `/api/shan/rooms/${room.body.id}/invites`, second, { user_id: third });
  assert.equal(guestAgain.status, 400);
  assert.match(guestAgain.body.error, /ဖွင့်ထားသူ/);
  // And it is still on the owner's list, with their seat empty, to walk back into.
  const away = (await request('GET', '/api/shan/rooms', first)).body.find((row) => row.id === room.body.id);
  assert.equal(Boolean(away.joined), false);
  assert.equal((await request('POST', `/api/shan/rooms/${room.body.id}/leave`, second, {})).status, 200);
  // Empty, and still open: both of them keep it on their list — the one who opened it and the one
  // who was asked and said yes — until its owner shuts it or its hours run out.
  assert.equal((await request('GET', `/api/shan/rooms/${room.body.id}`, second)).status, 200);
  assert.ok((await request('GET', '/api/shan/rooms', second)).body.some((row) => row.id === room.body.id));
  assert.equal((await request('POST', `/api/shan/rooms/${room.body.id}/join`, first, {})).status, 200);
  assert.equal((await request('POST', `/api/shan/rooms/${room.body.id}/close`, first, {})).status, 200);
  for (const token of [first, second, outsider]) {
    assert.equal((await request('GET', `/api/shan/rooms/${room.body.id}`, token)).status, 404);
  }
});

// ဖိတ်မည် takes a name typed in as readily as a player tapped off the online list: whoever is asked
// need not be online, and the owner needs no list of them at all.
test('a room owner invites by username as well as by id', async () => {
  const room = await request('POST', '/api/shan/rooms', first, { name: 'Typed invite' });
  assert.equal(room.status, 201);
  // Letter case is not part of the name, and the stored spelling is what comes back.
  const invite = await request('POST', `/api/shan/rooms/${room.body.id}/invites`, first, { username: ' SeCoNd ' });
  assert.equal(invite.status, 201);
  const secondId = Number((await db.execute("SELECT id FROM users WHERE username = 'second'")).rows[0].id);
  assert.equal(invite.body.invitee_id, secondId);
  // The same name twice is the one invitation, and it says whose.
  const again = await request('POST', `/api/shan/rooms/${room.body.id}/invites`, first, { username: 'second' });
  assert.equal(again.status, 400);
  assert.match(again.body.error, /second/);
  // A name nobody answers to, your own name, and a body naming neither or both.
  const missing = await request('POST', `/api/shan/rooms/${room.body.id}/invites`, first, { username: 'nobody-here' });
  assert.equal(missing.status, 404);
  assert.match(missing.body.error, /nobody-here/);
  assert.equal((await request('POST', `/api/shan/rooms/${room.body.id}/invites`, first, { username: 'first' })).status, 400);
  assert.equal((await request('POST', `/api/shan/rooms/${room.body.id}/invites`, first, {})).status, 400);
  assert.equal((await request('POST', `/api/shan/rooms/${room.body.id}/invites`, first, { username: 'outsider', user_id: secondId })).status, 400);
  // Accepting a typed invitation seats them like any other.
  assert.equal((await request('POST', `/api/shan/invites/${invite.body.id}/respond`, second, { accept: true })).status, 200);
  assert.equal((await request('GET', `/api/shan/rooms/${room.body.id}`, second)).body.members.length, 2);
  // A player already at the table is not invited again, and the message says who.
  const seated = await request('POST', `/api/shan/rooms/${room.body.id}/invites`, first, { username: 'second' });
  assert.equal(seated.status, 400);
  assert.match(seated.body.error, /second/);
  for (const token of [second, first]) await request('POST', `/api/shan/rooms/${room.body.id}/leave`, token, {});
});

test('a player who joins during a hand plays from the next hand', async () => {
  const [firstId, secondId] = [
    Number((await db.execute("SELECT id FROM users WHERE username = 'first'")).rows[0].id),
    Number((await db.execute("SELECT id FROM users WHERE username = 'second'")).rows[0].id),
  ];
  for (const id of [firstId, secondId]) await db.execute({ sql: 'UPDATE users SET balance = 60000 WHERE id = ?', args: [id] });
  const created = await request('POST', '/api/shan/rooms', first, {});
  assert.equal(created.status, 201);
  const room = created.body.id;
  const turn = await withTransaction((tx) => startTestBotBanker(tx, { roomId: room, userId: firstId }));
  const hand = await withTransaction((tx) => openNextHand(tx, turn.id));
  const stake = (await request('GET', `/api/shan/rooms/${room}/game`, first)).body.turn.minimum_bet;
  await withTransaction((tx) => holdBet(tx, { handId: hand.id, userId: firstId, stake, requestId: 'late_join_running_bet_01' }));
  await withTransaction((tx) => dealHand(tx, hand.id));

  // The invitation is accepted while that hand is running, so the seat waits it out.
  const invite = await request('POST', `/api/shan/rooms/${room}/invites`, first, { user_id: secondId });
  assert.equal(invite.status, 201);
  const accepted = await request('POST', `/api/shan/invites/${invite.body.id}/respond`, second, { accept: true });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.wait_for_next_hand, true);
  assert.equal(Number(accepted.body.wait_for_hand_id), hand.id);
  assert.equal((await request('GET', `/api/shan/rooms/${room}/game`, second)).body.hand.wait_for_next_hand, true);
  const early = await request('POST', `/api/shan/local/hands/${hand.id}/bets`, second, { stake, request_id: 'late_join_early_bet_01' });
  assert.equal(early.status, 400);
  assert.match(early.body.error ?? '', /next hand/i);

  // The running hand ends; the next one opens with the waiting seat admitted.
  await db.execute({ sql: "UPDATE shan_bets SET status = 'refunded' WHERE hand_id = ?", args: [hand.id] });
  await db.execute({ sql: "UPDATE shan_hands SET status = 'settled', settled_at = datetime('now') WHERE id = ?", args: [hand.id] });
  await db.execute({ sql: 'UPDATE shan_banker_turns SET hands_played = hands_played + 1 WHERE id = ?', args: [turn.id] });
  const next = await withTransaction((tx) => openNextHand(tx, turn.id));
  assert.equal(Number((await db.execute({ sql: 'SELECT wait_for_hand_id FROM shan_room_members WHERE room_id = ? AND user_id = ?', args: [room, secondId] })).rows[0].wait_for_hand_id ?? 0), 0);
  const view = (await request('GET', `/api/shan/rooms/${room}/game`, second)).body;
  assert.equal(view.hand.id, next.id);
  assert.equal(view.hand.wait_for_next_hand, false);
  assert.equal((await request('POST', `/api/shan/local/hands/${next.id}/bets`, second, { stake, request_id: 'late_join_next_bet_01' })).status, 200);
});

test('room view names every seat and publishes its point balance', async () => {
  const [firstId, secondId] = [
    Number((await db.execute("SELECT id FROM users WHERE username = 'first'")).rows[0].id),
    Number((await db.execute("SELECT id FROM users WHERE username = 'second'")).rows[0].id),
  ];
  await db.execute({ sql: 'UPDATE users SET balance = 7400 WHERE id = ?', args: [firstId] });
  await db.execute({ sql: 'UPDATE users SET balance = 250 WHERE id = ?', args: [secondId] });
  const room = Number((await db.execute({ sql: 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', args: [firstId] })).rows[0].id);
  for (const id of [firstId, secondId]) await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [room, id] });
  const priorBot = (await db.execute("SELECT value FROM settings WHERE key = 'shan_local_bot_player_id'")).rows[0]?.value ?? null;
  await db.execute({ sql: "INSERT OR REPLACE INTO settings(key, value) VALUES ('shan_local_bot_player_id', ?)", args: [String(secondId)] });
  try {
    const view = await request('GET', `/api/shan/rooms/${room}`, first);
    assert.equal(view.status, 200);
    const seats = new Map(view.body.members.map((member) => [Number(member.id), member]));
    assert.equal(seats.get(firstId).name, 'first');
    assert.equal(seats.get(firstId).username, 'first');
    assert.equal(seats.get(firstId).points, 7400);
    assert.equal(seats.get(firstId).is_bot, false);
    assert.equal(seats.get(secondId).points, 250);
    assert.equal(seats.get(secondId).is_bot, true);
  } finally {
    if (priorBot === null) await db.execute("DELETE FROM settings WHERE key = 'shan_local_bot_player_id'");
    else await db.execute({ sql: "INSERT OR REPLACE INTO settings(key, value) VALUES ('shan_local_bot_player_id', ?)", args: [priorBot] });
    await db.execute({ sql: 'DELETE FROM shan_room_members WHERE room_id = ?', args: [room] });
    await db.execute({ sql: 'DELETE FROM shan_rooms WHERE id = ?', args: [room] });
  }
});

test('bet reserve is atomic, limited by balance and idempotent', async () => {
  const user = Number((await db.execute("SELECT id FROM users WHERE username = 'first'")).rows[0].id);
  await db.execute({ sql: 'UPDATE users SET balance = 5000 WHERE id = ?', args: [user] });
  const room = Number((await db.execute({ sql: `INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id`, args: [user] })).rows[0].id);
  await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [room, user] });
  const turn = Number((await db.execute({ sql: `INSERT INTO shan_banker_turns(room_id, banker_is_bot, initial_bankroll, remaining_bankroll, status) VALUES (?, 1, 5000, 5000, 'active') RETURNING id`, args: [room] })).rows[0].id);
  const hand = Number((await db.execute({ sql: `INSERT INTO shan_hands(turn_id, hand_number, status, private_state) VALUES (?, 1, 'betting', '{}') RETURNING id`, args: [turn] })).rows[0].id);
  const bet = { handId: hand, userId: user, stake: 1000, requestId: 'bet_test_request_0001' };
  const initial = await withTransaction((tx) => holdBet(tx, bet));
  assert.equal(initial.reserved, 5000);
  assert.equal((await withTransaction((tx) => holdBet(tx, bet))).replay, true);
  assert.equal(Number((await db.execute({ sql: 'SELECT balance FROM game_point_wallets WHERE user_id = ?', args: [user] })).rows[0].balance), 0);
  assert.equal(Number((await db.execute({ sql: `SELECT COUNT(*) AS n FROM game_point_transactions WHERE user_id = ? AND type = 'bet' AND note = ?`, args: [user, `Shan hand ${hand}: reserve`] })).rows[0].n), 1);
  await assert.rejects(withTransaction((tx) => holdBet(tx, { ...bet, stake: 500 })), /Request ID already used/);
  assert.deepEqual(await withTransaction((tx) => dealHand(tx, hand)), { handId: hand, playerCount: 1 });
  await assert.rejects(withTransaction((tx) => dealHand(tx, hand)), /cannot be dealt/);
  const state = JSON.parse((await db.execute({ sql: 'SELECT private_state FROM shan_hands WHERE id = ?', args: [hand] })).rows[0].private_state);
  const cards = [...state.deck, ...state.banker, ...state.players.flatMap((player) => player.cards)];
  assert.equal(cards.length, 52);
  assert.equal(new Set(cards.map((card) => `${card.rank}:${card.suit}`)).size, 52);
  await assert.rejects(withTransaction((tx) => playerDraw(tx, { handId: hand, userId: user + 9999 })), /Player not found/);
  const settled = await withTransaction((tx) => settleHeldBet(tx, { betId: initial.id, outcome: 'win', multiplier: 2 }));
  assert.deepEqual(settled, { betId: initial.id, payout: 2000, fee: 100, bankroll: 3000 });
  assert.equal(Number((await db.execute({ sql: 'SELECT balance FROM game_point_wallets WHERE user_id = ?', args: [user] })).rows[0].balance), 6900);
  await assert.rejects(withTransaction((tx) => settleHeldBet(tx, { betId: initial.id, outcome: 'win', multiplier: 2 })), /already settled/);
});

test('a full 52-card hand rejects another bet without holding its funds', async () => {
  const users = [];
  for (let i = 0; i < 17; i++) {
    const row = await db.execute({ sql: `INSERT INTO users(username, password_hash, role, name, balance)
      VALUES (?, 'unused', 'user', ?, 3000) RETURNING id`, args: [`capacity-${i}`, `Capacity ${i}`] });
    users.push(Number(row.rows[0].id));
  }
  const room = Number((await db.execute({ sql: 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', args: [users[0]] })).rows[0].id);
  for (const user of users) await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [room, user] });
  const turn = Number((await db.execute({ sql: `INSERT INTO shan_banker_turns(room_id, banker_is_bot, initial_bankroll, remaining_bankroll, status)
    VALUES (?, 1, 5000, 5000, 'active') RETURNING id`, args: [room] })).rows[0].id);
  const hand = Number((await db.execute({ sql: `INSERT INTO shan_hands(turn_id, hand_number, status, private_state)
    VALUES (?, 1, 'betting', '{}') RETURNING id`, args: [turn] })).rows[0].id);
  for (const [index, userId] of users.slice(0, 16).entries()) {
    // Synthetic legacy holds exercise the independent deck-capacity guard.
    // Current bankroll coverage rules normally limit the count much earlier.
    await db.execute({ sql: `INSERT INTO shan_bets(hand_id, user_id, request_id, stake, reserved, status) VALUES (?, ?, ?, 500, 1500, 'held')`,
      args: [hand, userId, `capacity_request_${index}_0000`] });
  }
  await assert.rejects(withTransaction((tx) => holdBet(tx, { handId: hand, userId: users[16], stake: 500, requestId: 'capacity_request_16_0000' })), /Hand is full/);
  assert.equal(Number((await db.execute({ sql: 'SELECT balance FROM game_point_wallets WHERE user_id = ?', args: [users[16]] })).rows[0].balance), 3000);
  assert.deepEqual(await withTransaction((tx) => dealHand(tx, hand)), { handId: hand, playerCount: 16 });
});

test('human banker bankroll is held and returned once after a completed turn', async () => {
  const user = Number((await db.execute("SELECT id FROM users WHERE username = 'second'")).rows[0].id);
  await db.execute({ sql: 'UPDATE users SET balance = 40000 WHERE id = ?', args: [user] });
  const room = Number((await db.execute({ sql: `INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id`, args: [user] })).rows[0].id);
  await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [room, user] });
  const turn = await withTransaction((tx) => startHumanBanker(tx, { roomId: room, userId: user, bankroll: 30000 }));
  assert.equal(Number((await db.execute({ sql: 'SELECT balance FROM game_point_wallets WHERE user_id = ?', args: [user] })).rows[0].balance), 10000);
  const hand = await withTransaction((tx) => openNextHand(tx, turn.id));
  assert.equal(hand.hand_number, 1);
  await assert.rejects(withTransaction((tx) => openNextHand(tx, turn.id)), /Previous hand/);
  await assert.rejects(withTransaction((tx) => finishHumanBanker(tx, turn.id)), /not complete/);
  await db.execute({ sql: `UPDATE shan_hands SET status = 'settled' WHERE id = ?`, args: [hand.id] });
  await db.execute({ sql: `UPDATE shan_banker_turns SET hands_played = 5, remaining_bankroll = 40000 WHERE id = ?`, args: [turn.id] });
  assert.deepEqual(await withTransaction((tx) => finishHumanBanker(tx, turn.id)), { turnId: turn.id, bankerReturn: 39500, commission: 500 });
  assert.equal(Number((await db.execute({ sql: 'SELECT balance FROM game_point_wallets WHERE user_id = ?', args: [user] })).rows[0].balance), 49500);
  await assert.rejects(withTransaction((tx) => finishHumanBanker(tx, turn.id)), /not found/);
  // A room of their own has no bot in it, so the chair comes back round to the only player in it:
  // theirs to take again, and the bot's to stay out of (services/shan-room.js).
  assert.deepEqual(await nextBanker(db, room), { is_bot: false, user_id: user });
  await assert.rejects(withTransaction((tx) => startTestBotBanker(tx, { roomId: room, userId: user })), /another banker/);
  const again = await withTransaction((tx) => startHumanBanker(tx, { roomId: room, userId: user, bankroll: 5000 }));
  assert.equal(again.banker_user_id, user);
  // Put the table away: an open turn of this one's own is nobody else's business.
  await db.execute({ sql: "UPDATE shan_banker_turns SET status = 'finished' WHERE id = ?", args: [again.id] });
  await db.execute({ sql: 'DELETE FROM shan_room_members WHERE room_id = ?', args: [room] });
  await db.execute({ sql: "UPDATE shan_rooms SET status = 'closed' WHERE id = ?", args: [room] });
});

test('one player with do still forces the banker to draw on 0–3', async () => {
  const user = Number((await db.execute("SELECT id FROM users WHERE username = 'first'")).rows[0].id);
  const banker = Number((await db.execute("SELECT id FROM users WHERE username = 'second'")).rows[0].id);
  const c = (rank, suit) => ({ rank, suit });
  for (const isBot of [0, 1]) {
    const room = Number((await db.execute({ sql: 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', args: [user] })).rows[0].id);
    await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [room, user] });
    const turn = Number((await db.execute({ sql: "INSERT INTO shan_banker_turns(room_id, banker_is_bot, banker_user_id, initial_bankroll, remaining_bankroll, status) VALUES (?, ?, ?, 5000, 5000, 'active') RETURNING id", args: [room, isBot, isBot ? null : banker] })).rows[0].id);
    const hand = Number((await db.execute({ sql: "INSERT INTO shan_hands(turn_id, hand_number, status, private_state) VALUES (?, 1, 'betting', '{}') RETURNING id", args: [turn] })).rows[0].id);
    await withTransaction((tx) => holdBet(tx, { handId: hand, userId: user, stake: 500, requestId: `solo_do_${isBot}_request_0001` }));
    const state = { deck: [c('K', 'clubs')], banker: [c('A', 'clubs'), c('9', 'diamonds')], players: [{ userId: user, cards: [c('4', 'spades'), c('4', 'hearts')], stood: true }] };
    await db.execute({ sql: "UPDATE shan_hands SET status = 'playing', private_state = ? WHERE id = ?", args: [JSON.stringify(state), hand] });
    if (isBot) await withTransaction((tx) => advanceBotIfReady(tx, hand));
    else {
      await withTransaction((tx) => bankerDraw(tx, hand));
      await withTransaction((tx) => finishHand(tx, hand));
    }
    const result = (await db.execute({ sql: 'SELECT status, private_state FROM shan_hands WHERE id = ?', args: [hand] })).rows[0];
    assert.equal(result.status, 'settled');
    assert.equal(JSON.parse(result.private_state).banker.length, 3);
  }
});

test('three-point banker catches and settles a three-card player once', async () => {
  const user = Number((await db.execute("SELECT id FROM users WHERE username = 'first'")).rows[0].id);
  await db.execute({ sql: 'UPDATE users SET balance = 5000 WHERE id = ?', args: [user] });
  const room = Number((await db.execute({ sql: 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', args: [user] })).rows[0].id);
  await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [room, user] });
  const turn = Number((await db.execute({ sql: `INSERT INTO shan_banker_turns(room_id, banker_is_bot, initial_bankroll, remaining_bankroll, status) VALUES (?, 1, 5000, 5000, 'active') RETURNING id`, args: [room] })).rows[0].id);
  const hand = Number((await db.execute({ sql: `INSERT INTO shan_hands(turn_id, hand_number, status, private_state) VALUES (?, 1, 'betting', '{}') RETURNING id`, args: [turn] })).rows[0].id);
  await withTransaction((tx) => holdBet(tx, { handId: hand, userId: user, stake: 1000, requestId: 'catch_test_request_01' }));
  const card = (rank, suit) => ({ rank, suit });
  const state = { deck: [], banker: [card('A', 'clubs'), card('2', 'diamonds')], players: [{ userId: user, cards: [card('2', 'spades'), card('3', 'hearts'), card('4', 'clubs')], stood: true }] };
  await db.execute({ sql: `UPDATE shan_hands SET status = 'playing', private_state = ? WHERE id = ?`, args: [JSON.stringify(state), hand] });
  await db.execute({ sql: `UPDATE settings SET value = ? WHERE key = 'shan_bot_settings'`, args: [JSON.stringify({ bankroll: 50000, mode: 'manual', stand_at: 6, catch_enabled: true })] });
  const step = await withTransaction((tx) => runBotStep(tx, hand));
  assert.equal(step.action, 'catch');
  assert.equal(step.targetId, user);
  const result = step.result;
  assert.equal(result.outcome, 'win');
  assert.equal(result.multiplier, 1);
  assert.equal(result.settlement.payout, 1000);
  assert.equal(result.settlement.fee, 50);
  const view = (await request('GET', `/api/shan/rooms/${room}/game`, first)).body;
  assert.equal(view.hand.single_catch_complete, true);
  assert.equal(view.catch_events[0].single_opponent, true);
  assert.deepEqual(view.catch_events[0].player_cards, state.players[0].cards);
  await assert.rejects(withTransaction((tx) => catchPlayer(tx, { handId: hand, userId: user })), /Player not found/);
  await assert.rejects(withTransaction((tx) => playerStand(tx, { handId: hand, userId: user })), /Player not found/);
});

test('one-player human banker catch reveals the cards only to the two participants', async () => {
  const ids = (await db.execute("SELECT id FROM users WHERE username IN ('first', 'second', 'outsider') ORDER BY id")).rows.map((row) => Number(row.id));
  for (const userId of ids) await db.execute({ sql: 'UPDATE users SET balance = 10000 WHERE id = ?', args: [userId] });
  const room = Number((await db.execute({ sql: 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', args: [ids[0]] })).rows[0].id);
  for (const userId of ids) await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [room, userId] });
  const turn = await withTransaction((tx) => startHumanBanker(tx, { roomId: room, userId: ids[0], bankroll: 5000 }));
  const hand = await withTransaction((tx) => openNextHand(tx, turn.id));
  await withTransaction((tx) => holdBet(tx, { handId: hand.id, userId: ids[1], stake: 500, requestId: 'human_single_catch_0001' }));
  const c = (rank, suit) => ({ rank, suit });
  const state = { deck: [], banker: [c('A', 'clubs'), c('2', 'diamonds')], players: [
    { userId: ids[1], cards: [c('2', 'spades'), c('3', 'hearts'), c('4', 'clubs')], stood: true },
  ] };
  await db.execute({ sql: `UPDATE shan_hands SET status = 'playing', private_state = ? WHERE id = ?`, args: [JSON.stringify(state), hand.id] });
  await withTransaction((tx) => catchPlayer(tx, { handId: hand.id, userId: ids[1] }));
  const banker = (await request('GET', `/api/shan/rooms/${room}/game`, first)).body;
  const player = (await request('GET', `/api/shan/rooms/${room}/game`, second)).body;
  const spectator = (await request('GET', `/api/shan/rooms/${room}/game`, outsider)).body;
  assert.equal(banker.catch_events[0].single_opponent, true);
  assert.deepEqual(banker.catch_events[0].banker_cards, state.banker);
  assert.equal(banker.catch_events[0].banker_user_id, ids[0]);
  assert.deepEqual(banker.catch_events[0].player_cards, state.players[0].cards);
  assert.deepEqual(player.catch_events[0].player_cards, state.players[0].cards);
  assert.equal(spectator.catch_events[0].player_cards, undefined);
});

test('hand settlement collects losses first and pays highest winning hand first', async () => {
  const ids = (await db.execute("SELECT id FROM users WHERE username IN ('first', 'second', 'outsider') ORDER BY id")).rows.map((row) => Number(row.id));
  for (const id of ids) await db.execute({ sql: 'UPDATE users SET balance = 5000 WHERE id = ?', args: [id] });
  const room = Number((await db.execute({ sql: 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', args: [ids[0]] })).rows[0].id);
  for (const id of ids) await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [room, id] });
  const turn = Number((await db.execute({ sql: `INSERT INTO shan_banker_turns(room_id, banker_is_bot, initial_bankroll, remaining_bankroll, status) VALUES (?, 1, 5000, 9000, 'active') RETURNING id`, args: [room] })).rows[0].id);
  const hand = Number((await db.execute({ sql: `INSERT INTO shan_hands(turn_id, hand_number, status, private_state) VALUES (?, 1, 'betting', '{}') RETURNING id`, args: [turn] })).rows[0].id);
  for (const [index, id] of ids.entries()) await withTransaction((tx) => holdBet(tx, { handId: hand, userId: id, stake: 1000, requestId: `end_hand_test_user_${index}` }));
  // Simulate a legacy underfunded hand to verify deterministic shortfall recovery.
  await db.execute({ sql: 'UPDATE shan_banker_turns SET remaining_bankroll = 500 WHERE id = ?', args: [turn] });
  const c = (rank, suit) => ({ rank, suit });
  const state = { deck: [c('K', 'spades')], banker: [c('A', 'clubs'), c('2', 'diamonds')], players: [
    { userId: ids[0], cards: [c('4', 'diamonds'), c('6', 'clubs')], stood: true },
    { userId: ids[1], cards: [c('9', 'spades'), c('7', 'hearts'), c('2', 'clubs')], stood: true },
    // Nine without a pair, so the shortfall order stays 1× (pair would pay 2×).
    { userId: ids[2], cards: [c('8', 'hearts'), c('7', 'diamonds'), c('4', 'diamonds')], stood: true },
  ] };
  await db.execute({ sql: `UPDATE shan_hands SET status = 'playing', private_state = ? WHERE id = ?`, args: [JSON.stringify(state), hand] });
  const view = await request('GET', `/api/shan/rooms/${room}/game`, first);
  assert.equal(view.status, 200);
  assert.deepEqual(view.body.hand.own_cards, state.players[0].cards);
  assert.equal(JSON.stringify(view.body).includes('"deck"'), false);
  assert.equal(JSON.stringify(view.body).includes('"banker":'), false);
  // The bankroll the banker has left is not a secret — the table is shown it beside their name —
  // while the deck and the hands still in play stay on the server.
  assert.equal(view.body.turn.remaining_bankroll, 500);
  assert.equal(JSON.stringify(view.body).includes('"rank":"K"'), false);
  assert.equal(JSON.stringify(view.body).includes('"rank":"9"'), false);
  // Banker on 0–3 must draw; K keeps the hand at three points.
  await withTransaction((tx) => bankerDraw(tx, hand));
  const result = await withTransaction((tx) => finishHand(tx, hand));
  assert.deepEqual(result.settlements.map((item) => [item.userId, item.outcome, item.payout]), [[ids[0], 'loss', 0], [ids[2], 'win', 1000], [ids[1], 'win', 500]]);
  const finishedView = (await request('GET', `/api/shan/rooms/${room}/game`, first)).body;
  assert.equal(finishedView.catch_events.length, 3);
  assert.deepEqual(finishedView.catch_events.map((event) => event.caught), [false, false, false]);
  assert.deepEqual(finishedView.catch_events.map((event) => event.batch_size), [3, 3, 3]);
  assert.deepEqual(finishedView.catch_events[0].player_cards, state.players[0].cards);
  assert.equal(JSON.stringify(finishedView).includes('"deck"'), false);
  assert.equal(Number((await db.execute({ sql: 'SELECT hands_played FROM shan_banker_turns WHERE id = ?', args: [turn] })).rows[0].hands_played), 1);
  await assert.rejects(withTransaction((tx) => finishHand(tx, hand)), /not found/);
});

test('local game actions require explicit local mode and the correct banker', async () => {
  const firstId = Number((await db.execute("SELECT id FROM users WHERE username = 'first'")).rows[0].id);
  const secondId = Number((await db.execute("SELECT id FROM users WHERE username = 'second'")).rows[0].id);
  await db.execute({ sql: 'UPDATE users SET balance = 10000 WHERE id IN (?, ?)', args: [firstId, secondId] });
  const room = await request('POST', '/api/shan/rooms', first, {});
  const invite = await request('POST', `/api/shan/rooms/${room.body.id}/invites`, first, { user_id: secondId });
  await request('POST', `/api/shan/invites/${invite.body.id}/respond`, second, { accept: true });
  process.env.SHAN_LOCAL_GAME = '0';
  assert.equal((await request('POST', `/api/shan/local/rooms/${room.body.id}/banker`, first, { bankroll: 5000, accept_rules: true })).status, 404);
  process.env.SHAN_LOCAL_GAME = '1';
  assert.equal((await request('POST', `/api/shan/local/rooms/${room.body.id}/banker`, first, { bankroll: 5000, accept_rules: false })).status, 400);
  const turn = await request('POST', `/api/shan/local/rooms/${room.body.id}/banker`, first, { bankroll: 5000, accept_rules: true });
  assert.equal(turn.status, 201);
  const starting = (await request('GET', `/api/shan/rooms/${room.body.id}/game`, second)).body;
  assert.equal(starting.turn.initial_bankroll, 5000);
  assert.equal(starting.turn.minimum_bet, 500);
  assert.ok((await db.execute({ sql: 'SELECT rules_accepted_at FROM shan_banker_turns WHERE id = ?', args: [turn.body.id] })).rows[0].rules_accepted_at);
  assert.equal((await request('POST', `/api/shan/rooms/${room.body.id}/leave`, second, {})).status, 400);
  assert.equal((await request('POST', `/api/shan/local/turns/${turn.body.id}/hands`, second, {})).status, 403);
  const hand = await request('POST', `/api/shan/local/turns/${turn.body.id}/hands`, first, {});
  assert.equal(hand.status, 201);
  assert.equal((await request('POST', `/api/shan/local/hands/${hand.body.id}/bets`, second, { stake: 500, request_id: 'local_api_test_bet_01' })).status, 200);
  assert.equal((await request('POST', `/api/shan/local/hands/${hand.body.id}/deal`, second, {})).status, 403);
  assert.equal((await request('POST', `/api/shan/local/hands/${hand.body.id}/deal`, first, {})).status, 200);
  const playing = (await request('GET', `/api/shan/rooms/${room.body.id}/game`, second)).body;
  assert.equal(playing.hand.own_cards.length, 2);
  assert.equal(playing.turn.initial_bankroll, undefined);
  assert.equal(playing.turn.minimum_bet, 500);
  const playerId = Number((await db.execute("SELECT id FROM users WHERE username = 'second'")).rows[0].id);
  const card = (rank, suit) => ({ rank, suit });
  const state = { deck: [card('2', 'clubs')], banker: [card('A', 'spades'), card('8', 'hearts')],
    players: [{ userId: playerId, cards: [card('K', 'spades'), card('9', 'diamonds')], stood: true }] };
  await db.execute({ sql: `UPDATE shan_hands SET private_state = ? WHERE id = ?`, args: [JSON.stringify(state), hand.body.id] });
  assert.equal((await request('GET', `/api/shan/rooms/${room.body.id}/game`, first)).body.hand.banker_can_draw, false);
  assert.deepEqual((await request('GET', `/api/shan/rooms/${room.body.id}/game`, second)).body.hand.available_actions, []);
  state.banker = [card('A', 'spades'), card('9', 'hearts')];
  await db.execute({ sql: `UPDATE shan_hands SET private_state = ? WHERE id = ?`, args: [JSON.stringify(state), hand.body.id] });
  assert.equal((await request('GET', `/api/shan/rooms/${room.body.id}/game`, first)).body.hand.banker_can_draw, true);
  assert.equal((await request('GET', `/api/shan/rooms/${room.body.id}/game`, second)).body.hand.banker_can_draw, false);
  state.banker = [card('4', 'spades'), card('4', 'hearts')];
  state.players[0].cards = [card('4', 'diamonds'), card('5', 'clubs')];
  await db.execute({ sql: `UPDATE shan_hands SET private_state = ? WHERE id = ?`, args: [JSON.stringify(state), hand.body.id] });
  const bankerDo = (await request('GET', `/api/shan/rooms/${room.body.id}/game`, first)).body;
  const playerDo = (await request('GET', `/api/shan/rooms/${room.body.id}/game`, second)).body;
  assert.equal(bankerDo.hand.own_do, true);
  assert.equal(bankerDo.hand.banker_can_draw, false);
  assert.equal(playerDo.hand.own_do, true);
  assert.deepEqual(playerDo.hand.available_actions, []);
  assert.equal((await request('POST', `/api/shan/local/hands/${hand.body.id}/banker-draw`, first, {})).status, 400);
});

test('local bot game can deal, stand and settle using test bankroll', async () => {
  const user = Number((await db.execute("SELECT id FROM users WHERE username = 'first'")).rows[0].id);
  await db.execute({ sql: 'UPDATE users SET balance = 10000 WHERE id = ?', args: [user] });
  const settings = { bankroll: 5000, mode: 'manual', stand_at: 0, catch_enabled: false };
  assert.equal((await request('PUT', '/api/shan/settings', admin, settings)).status, 200);
  const room = await request('POST', '/api/shan/rooms', first, {});
  const started = await request('POST', `/api/shan/local/rooms/${room.body.id}/bot`, first, {});
  assert.equal(started.status, 201);
  const hand = started.body.hand.id;
  assert.equal((await request('POST', `/api/shan/local/hands/${hand}/bets`, first, { stake: 500, request_id: 'local_bot_test_bet_01' })).status, 200);
  const card = (rank, suit) => ({ rank, suit });
  const state = { deck: [], banker: [card('4', 'spades'), card('4', 'diamonds')], players: [{ userId: user, cards: [card('4', 'hearts'), card('4', 'clubs')], stood: false }] };
  await db.execute({ sql: `UPDATE shan_hands SET status = 'playing', private_state = ? WHERE id = ?`, args: [JSON.stringify(state), hand] });
  assert.equal((await request('POST', `/api/shan/local/hands/${hand}/bot/finish`, first, {})).status, 400);
  assert.equal((await request('POST', `/api/shan/local/hands/${hand}/bot/step`, first, {})).status, 400);
  assert.equal((await request('POST', `/api/shan/local/hands/${hand}/banker-draw`, first, {})).status, 404);
  const unchanged = JSON.parse((await db.execute({ sql: 'SELECT private_state FROM shan_hands WHERE id = ?', args: [hand] })).rows[0].private_state);
  assert.deepEqual(unchanged.banker, state.banker);
  assert.equal((await request('POST', `/api/shan/local/hands/${hand}/stand`, first, {})).status, 200);
  const finished = await db.execute({ sql: 'SELECT status, payout FROM shan_bets WHERE hand_id = ?', args: [hand] });
  assert.equal(finished.rows[0].status, 'settled');
  assert.equal(Number(finished.rows[0].payout), 0);
  // Both hands are a pair of fours — eight points, ဒို — so the spade in the banker's pair takes it, and
  // its pair pays double: the 500 stake costs 1000 of the 1500 the bet reserved.
  assert.equal(Number((await db.execute({ sql: 'SELECT balance FROM game_point_wallets WHERE user_id = ?', args: [user] })).rows[0].balance), 9000);
});

test('randomly dealt local bot hand completes after the player action', async () => {
  const user = Number((await db.execute("SELECT id FROM users WHERE username = 'first'")).rows[0].id);
  await db.execute({ sql: 'UPDATE users SET balance = 10000 WHERE id = ?', args: [user] });
  const room = await request('POST', '/api/shan/rooms', first, {});
  const started = await request('POST', `/api/shan/local/rooms/${room.body.id}/bot`, first, {});
  const hand = started.body.hand.id;
  assert.equal((await request('POST', `/api/shan/local/hands/${hand}/bets`, first, { stake: 500, request_id: 'local_bot_random_bet_01' })).status, 200);
  assert.equal((await request('POST', `/api/shan/local/hands/${hand}/bot/deal`, first, {})).status, 200);
  const game = (await request('GET', `/api/shan/rooms/${room.body.id}/game`, first)).body;
  if (game.hand.status === 'playing') {
    const { playerActions } = await import('../src/services/shan-actions.js');
    const choices = playerActions(game.hand.own_cards);
    const action = choices.includes('stand') ? 'stand' : 'draw';
    assert.equal((await request('POST', `/api/shan/local/hands/${hand}/${action}`, first, {})).status, 200);
  }
  const current = (await db.execute({ sql: 'SELECT status, private_state FROM shan_hands WHERE id = ?', args: [hand] })).rows[0];
  if (current.status === 'playing' && JSON.parse(current.private_state).botCatchNotBeforeMs) await withTransaction((tx) => advanceBotIfReady(tx, hand, Date.now() + 4000));
  const result = await db.execute({ sql: 'SELECT status FROM shan_hands WHERE id = ?', args: [hand] });
  assert.equal(result.rows[0].status, 'settled');
});

test('multiple-player catches wait for all players and use each catch-time banker hand', async () => {
  const ids = (await db.execute("SELECT id FROM users WHERE username IN ('first', 'second') ORDER BY id")).rows.map((row) => Number(row.id));
  for (const id of ids) await db.execute({ sql: 'UPDATE users SET balance = 3000 WHERE id = ?', args: [id] });
  const room = Number((await db.execute({ sql: 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', args: [ids[0]] })).rows[0].id);
  for (const id of ids) await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [room, id] });
  const turn = Number((await db.execute({ sql: `INSERT INTO shan_banker_turns(room_id, banker_is_bot, initial_bankroll, remaining_bankroll, status) VALUES (?, 1, 5000, 5000, 'active') RETURNING id`, args: [room] })).rows[0].id);
  const hand = Number((await db.execute({ sql: `INSERT INTO shan_hands(turn_id, hand_number, status, private_state) VALUES (?, 1, 'betting', '{}') RETURNING id`, args: [turn] })).rows[0].id);
  for (const [index, id] of ids.entries()) await withTransaction((tx) => holdBet(tx, { handId: hand, userId: id, stake: 500, requestId: `early_catch_test_${index}_01` }));
  await db.execute({ sql: `UPDATE settings SET value = ? WHERE key = 'shan_bot_settings'`, args: [JSON.stringify({ bankroll: 5000, mode: 'manual', stand_at: 5, catch_enabled: true })] });
  const c = (rank, suit) => ({ rank, suit });
  const state = { deck: [c('K', 'clubs'), c('4', 'clubs')], banker: [c('A', 'clubs'), c('2', 'diamonds')], players: [
    { userId: ids[0], cards: [c('2', 'spades'), c('3', 'hearts')], stood: false },
    { userId: ids[1], cards: [c('4', 'diamonds'), c('2', 'clubs')], stood: false },
  ] };
  await db.execute({ sql: `UPDATE shan_hands SET status = 'playing', private_state = ? WHERE id = ?`, args: [JSON.stringify(state), hand] });
  await withTransaction((tx) => playerDraw(tx, { handId: hand, userId: ids[0] }));
  const afterDraw = JSON.parse((await db.execute({ sql: 'SELECT private_state FROM shan_hands WHERE id = ?', args: [hand] })).rows[0].private_state);
  assert.equal(afterDraw.players[0].cards.length, 3);
  assert.deepEqual(await withTransaction((tx) => advanceBotIfReady(tx, hand, afterDraw.botCatchNotBeforeMs - 1)), { advanced: false });
  assert.equal(JSON.parse((await db.execute({ sql: 'SELECT private_state FROM shan_hands WHERE id = ?', args: [hand] })).rows[0].private_state).pendingCatches, undefined);
  assert.deepEqual(await withTransaction((tx) => advanceBotIfReady(tx, hand, afterDraw.botCatchNotBeforeMs)), { advanced: false });
  const bets = (await db.execute({ sql: 'SELECT user_id, status, payout FROM shan_bets WHERE hand_id = ? ORDER BY id', args: [hand] })).rows;
  assert.equal(bets[0].status, 'held');
  assert.equal(Number(bets[0].payout), 0);
  assert.equal(bets[1].status, 'held');
  assert.equal(Number((await db.execute({ sql: 'SELECT balance FROM game_point_wallets WHERE user_id = ?', args: [ids[0]] })).rows[0].balance), 500);
  await assert.rejects(withTransaction((tx) => catchPlayer(tx, { handId: hand, userId: ids[0] })), /already been caught/);
  assert.equal((await db.execute({ sql: 'SELECT status FROM shan_hands WHERE id = ?', args: [hand] })).rows[0].status, 'playing');
  // A subsequent banker draw must not change the already-settled comparison.
  await withTransaction((tx) => bankerDraw(tx, hand));
  const firstView = (await request('GET', `/api/shan/rooms/${room}/game`, first)).body;
  const secondView = (await request('GET', `/api/shan/rooms/${room}/game`, second)).body;
  assert.equal(firstView.hand.my_bet.outcome, null);
  assert.deepEqual(firstView.hand.available_actions, []);
  assert.equal(firstView.hand.players[0].caught, true);
  assert.deepEqual(firstView.catch_events, []);
  assert.equal(secondView.hand.my_bet.outcome, null);
  assert.deepEqual(secondView.hand.my_bet.banker_cards, []);
  assert.deepEqual(secondView.hand.available_actions, ['draw', 'stand']);
  assert.equal((await request('POST', `/api/shan/local/hands/${hand}/stand`, second, {})).status, 200);
  const afterFinish = (await request('GET', `/api/shan/rooms/${room}/game`, second)).body;
  assert.equal(afterFinish.hand.status, 'settled');
  assert.equal(afterFinish.catch_events.length, 2);
  assert.equal(afterFinish.catch_events[0].user_id, ids[0]);
  assert.equal(afterFinish.catch_events[0].caught, true);
  assert.equal(afterFinish.catch_events[0].outcome, 'win');
  assert.equal(afterFinish.catch_events[0].amount, 475);
  assert.deepEqual(afterFinish.catch_events[0].banker_cards, state.banker);
  assert.deepEqual(afterFinish.catch_events[0].player_cards, afterDraw.players[0].cards);
  assert.equal(afterFinish.catch_events[0].batch_size, 2);
  assert.equal(afterFinish.catch_events[0].batch_index, 0);
  assert.equal(afterFinish.catch_events[1].user_id, ids[1]);
  assert.equal(afterFinish.catch_events[1].caught, false);
  assert.equal(afterFinish.catch_events[1].banker_cards.length, 3);
  assert.equal(Number((await db.execute({ sql: 'SELECT balance FROM game_point_wallets WHERE user_id = ?', args: [ids[0]] })).rows[0].balance), 3475);
});

test('bot records multiple catches once and settles every house only after the last player', async () => {
  const ids = (await db.execute("SELECT id FROM users WHERE username IN ('first', 'second', 'outsider') ORDER BY id")).rows.map((row) => Number(row.id));
  for (const id of ids) await db.execute({ sql: 'UPDATE users SET balance = 3000 WHERE id = ?', args: [id] });
  const room = Number((await db.execute({ sql: 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', args: [ids[0]] })).rows[0].id);
  for (const id of ids) await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [room, id] });
  const turn = Number((await db.execute({ sql: `INSERT INTO shan_banker_turns(room_id, banker_is_bot, initial_bankroll, remaining_bankroll, status)
    VALUES (?, 1, 5000, 5000, 'active') RETURNING id`, args: [room] })).rows[0].id);
  const hand = Number((await db.execute({ sql: `INSERT INTO shan_hands(turn_id, hand_number, status, private_state)
    VALUES (?, 1, 'betting', '{}') RETURNING id`, args: [turn] })).rows[0].id);
  for (const [index, id] of ids.entries()) await withTransaction((tx) => holdBet(tx, { handId: hand, userId: id, stake: 500, requestId: `multi_catch_test_user_${index}` }));
  const c = (rank, suit) => ({ rank, suit });
  const state = { deck: [c('J', 'hearts')], banker: [c('A', 'clubs'), c('2', 'diamonds')], players: [
    { userId: ids[0], cards: [c('2', 'spades'), c('3', 'hearts'), c('4', 'clubs')], stood: true },
    { userId: ids[1], cards: [c('4', 'spades'), c('5', 'diamonds'), c('2', 'clubs')], stood: true },
    { userId: ids[2], cards: [c('4', 'diamonds'), c('3', 'clubs')], stood: false },
  ] };
  await db.execute({ sql: `UPDATE shan_hands SET status = 'playing', private_state = ? WHERE id = ?`, args: [JSON.stringify(state), hand] });
  await db.execute({ sql: `UPDATE settings SET value = ? WHERE key = 'shan_bot_settings'`, args: [JSON.stringify({ bankroll: 5000, mode: 'manual', stand_at: 5, catch_enabled: true })] });
  assert.deepEqual(await withTransaction((tx) => advanceBotIfReady(tx, hand)), { advanced: false });
  const saved = JSON.parse((await db.execute({ sql: 'SELECT private_state FROM shan_hands WHERE id = ?', args: [hand] })).rows[0].private_state);
  assert.equal(saved.pendingCatches.length, 2);
  assert.deepEqual(saved.pendingCatches.map((entry) => entry.userId), ids.slice(0, 2));
  assert.equal(Number((await db.execute({ sql: `SELECT COUNT(*) AS n FROM shan_bets WHERE hand_id = ? AND status = 'held'`, args: [hand] })).rows[0].n), 3);
  assert.equal(Number((await db.execute({ sql: 'SELECT remaining_bankroll FROM shan_banker_turns WHERE id = ?', args: [turn] })).rows[0].remaining_bankroll), 5000);
  assert.deepEqual((await request('GET', `/api/shan/rooms/${room}/game`, outsider)).body.catch_events, []);
  assert.equal((await request('POST', `/api/shan/local/hands/${hand}/stand`, outsider, {})).status, 200);
  const finished = (await request('GET', `/api/shan/rooms/${room}/game`, outsider)).body;
  assert.equal(finished.hand.status, 'settled');
  assert.deepEqual(finished.catch_events.map((event) => [event.user_id, event.outcome, event.caught]), [
    [ids[1], 'loss', true], [ids[0], 'win', true], [ids[2], 'win', false],
  ]);
  assert.deepEqual(finished.catch_events[0].banker_cards, state.banker);
  assert.deepEqual(finished.catch_events[1].banker_cards, state.banker);
  assert.equal(finished.catch_events[2].banker_cards.length, 3);
  assert.deepEqual(finished.catch_events.map((event) => event.batch_size), [3, 3, 3]);
  assert.deepEqual(finished.catch_events.map((event) => event.batch_index), [0, 1, 2]);
  assert.deepEqual(finished.catch_events[0].player_cards, state.players[1].cards);
  assert.deepEqual(finished.catch_events[1].player_cards, state.players[0].cards);
  assert.deepEqual(finished.catch_events[2].player_cards, state.players[2].cards);
});

test('fifth settled hand automatically closes the banker turn and chooses the next player', async () => {
  const ids = (await db.execute("SELECT id FROM users WHERE username IN ('first', 'second') ORDER BY id")).rows.map((row) => Number(row.id));
  for (const id of ids) await db.execute({ sql: 'UPDATE users SET balance = 5000 WHERE id = ?', args: [id] });
  const room = Number((await db.execute({ sql: 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', args: [ids[0]] })).rows[0].id);
  for (const id of ids) await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [room, id] });
  const turn = await withTransaction((tx) => startHumanBanker(tx, { roomId: room, userId: ids[0], bankroll: 5000 }));
  await db.execute({ sql: 'UPDATE shan_banker_turns SET hands_played = 4 WHERE id = ?', args: [turn.id] });
  const hand = await withTransaction((tx) => openNextHand(tx, turn.id));
  await withTransaction((tx) => holdBet(tx, { handId: hand.id, userId: ids[1], stake: 500, requestId: 'rotation_test_request_01' }));
  const c = (rank, suit) => ({ rank, suit });
  // Banker at 4 points may stand; below 4 would have to draw first.
  const state = { deck: [], banker: [c('2', 'clubs'), c('2', 'diamonds')], players: [{ userId: ids[1], cards: [c('4', 'hearts'), c('5', 'clubs')], stood: true }] };
  await db.execute({ sql: `UPDATE shan_hands SET status = 'playing', private_state = ? WHERE id = ?`, args: [JSON.stringify(state), hand.id] });
  assert.equal((await withTransaction((tx) => finishHand(tx, hand.id))).turnFinished, true);
  assert.equal((await db.execute({ sql: 'SELECT status FROM shan_banker_turns WHERE id = ?', args: [turn.id] })).rows[0].status, 'finished');
  assert.equal(Number((await db.execute({ sql: 'SELECT balance FROM game_point_wallets WHERE user_id = ?', args: [ids[0]] })).rows[0].balance), 4500);
  assert.deepEqual(await nextBanker(db, room), { is_bot: false, user_id: ids[1] });
});

// A banker plays on until the money is gone, player banker and bot alike: a bankroll too small for
// the minimum bet is still a bankroll, and only nought ends the turn. The five hands of a game end
// it too, whatever is left (the test above).
test('a banker plays on with a bankroll below the minimum bet and rotates at nought', async () => {
  const ids = (await db.execute("SELECT id FROM users WHERE username IN ('first', 'second') ORDER BY id")).rows.map((row) => Number(row.id));
  const room = Number((await db.execute({ sql: 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', args: [ids[0]] })).rows[0].id);
  for (const id of ids) await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [room, id] });
  const turn = Number((await db.execute({ sql: `INSERT INTO shan_banker_turns(room_id, banker_user_id, banker_is_bot, initial_bankroll, remaining_bankroll, hands_played, status)
    VALUES (?, ?, 0, 5000, 5000, 1, 'active') RETURNING id`, args: [room, ids[0]] })).rows[0].id);

  // 1 point left out of 5,000, with a minimum bet of 500: the next hand is still banked.
  await db.execute({ sql: 'UPDATE shan_banker_turns SET remaining_bankroll = 1 WHERE id = ?', args: [turn] });
  const hand = await withTransaction((tx) => openNextHand(tx, turn));
  assert.equal(hand.status, 'betting');
  // The turn cannot be closed while that point is there, either.
  await assert.rejects(withTransaction((tx) => finishHumanBanker(tx, turn)), /not complete/);

  // Nought ends it, and the seat goes round.
  await db.execute({ sql: `UPDATE shan_hands SET status = 'settled', settled_at = datetime('now') WHERE id = ?`, args: [hand.id] });
  await db.execute({ sql: 'UPDATE shan_banker_turns SET remaining_bankroll = 0 WHERE id = ?', args: [turn] });
  await assert.rejects(withTransaction((tx) => openNextHand(tx, turn)), /Banker turn is complete/);
  assert.equal((await withTransaction((tx) => finishHumanBanker(tx, turn))).bankerReturn, 0);
  assert.equal((await db.execute({ sql: 'SELECT status FROM shan_banker_turns WHERE id = ?', args: [turn] })).rows[0].status, 'finished');
  assert.deepEqual(await nextBanker(db, room), { is_bot: false, user_id: ids[1] });
  await db.execute({ sql: 'DELETE FROM shan_room_members WHERE room_id = ?', args: [room] });
  await db.execute({ sql: `UPDATE shan_rooms SET status = 'closed' WHERE id = ?`, args: [room] });
});

// The admin's own rooms. A ရိုးရိုး room fixes what every banker puts up, so the game is the same
// size whoever sits down — including the house bot; a VIP room leaves it to whoever takes the chair,
// as a player's own private room always has.
test('public rooms fix the banker bankroll while private rooms allow the banker to choose', async () => {
  const adminId = Number((await db.execute("SELECT id FROM users WHERE role = 'admin'")).rows[0].id);
  const player = Number((await db.execute("SELECT id FROM users WHERE username = 'second'")).rows[0].id);
  await db.execute({ sql: 'UPDATE game_point_wallets SET balance = 60000 WHERE user_id = ?', args: [player] });

  const normal = await withTransaction((tx) => createPublicRoom(tx, { adminId, name: 'ရိုးရိုး', roomType: 'normal', bankerBankroll: 5000 }));
  const vip = await withTransaction((tx) => createPublicRoom(tx, { adminId, name: 'VIP', roomType: 'vip' }));
  const vipBankroll = JSON.parse((await db.execute("SELECT value FROM settings WHERE key = 'shan_bot_settings'")).rows[0].value).bankroll;
  assert.equal(normal.banker_bankroll, 5000);
  assert.equal(vip.banker_bankroll, null);
  // Opened to everybody: the lobby offers both, and walking in needs no invitation.
  const lobby = await listPublicRooms(db);
  assert.deepEqual([normal.id, vip.id].map((id) => lobby.some((room) => room.id === id)), [true, true]);
  await withTransaction((tx) => joinPublicRoom(tx, normal.id, player));
  assert.equal(Number((await db.execute({ sql: 'SELECT COUNT(*) AS n FROM shan_room_members WHERE room_id = ? AND user_id = ?', args: [normal.id, player] })).rows[0].n), 1);

  // The room's figure, or nothing: a banker cannot name their own in a normal room.
  await assert.rejects(withTransaction((tx) => startHumanBanker(tx, { roomId: normal.id, userId: player, bankroll: 4000 })), /5000/);
  const turn = await withTransaction((tx) => startHumanBanker(tx, { roomId: normal.id, userId: player, bankroll: 5000 }));
  assert.equal(turn.initial_bankroll, 5000);

  // The bot banks a normal room on the same figure, not on its own bot setting (30,000 here).
  await db.execute({ sql: `UPDATE shan_banker_turns SET status = 'finished' WHERE id = ?`, args: [turn.id] });
  const botTurn = await withTransaction((tx) => startTestBotBanker(tx, { roomId: normal.id, userId: adminId, seatPassed: true }));
  assert.equal(botTurn.initial_bankroll, 5000);
  await db.execute({ sql: `UPDATE shan_banker_turns SET status = 'finished' WHERE id = ?`, args: [botTurn.id] });

  // VIP uses the server bot bankroll when no room-specific figure was configured.
  await withTransaction((tx) => joinPublicRoom(tx, vip.id, player));
  await assert.rejects(withTransaction((tx) => startHumanBanker(tx, { roomId: vip.id, userId: player, bankroll: vipBankroll + 1 })), /အတိအကျ/);
  const own = await withTransaction((tx) => startHumanBanker(tx, { roomId: vip.id, userId: player, bankroll: vipBankroll }));
  assert.equal(own.initial_bankroll, vipBankroll);
  await db.execute({ sql: `UPDATE shan_banker_turns SET status = 'finished' WHERE id = ?`, args: [own.id] });

  const privateRoom = Number((await db.execute({ sql: "INSERT INTO shan_rooms(owner_id, room_type, banker_bankroll) VALUES (?, 'normal', 5000) RETURNING id", args: [player] })).rows[0].id);
  await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [privateRoom, player] });
  const privateTurn = await withTransaction((tx) => startHumanBanker(tx, { roomId: privateRoom, userId: player, bankroll: 1000 }));
  const toppedUp = await withTransaction((tx) => topUpBankerBankroll(tx, { turnId: privateTurn.id, userId: player, points: 100 }));
  assert.equal(toppedUp.remaining_bankroll, 1100);
  await db.execute({ sql: "UPDATE shan_banker_turns SET status = 'finished' WHERE id = ?", args: [privateTurn.id] });
  await db.execute({ sql: 'DELETE FROM shan_room_members WHERE room_id = ?', args: [privateRoom] });
  await db.execute({ sql: "UPDATE shan_rooms SET status = 'closed' WHERE id = ?", args: [privateRoom] });

  // The type, and the figure with it, is between games only.
  await db.execute({ sql: `INSERT INTO shan_banker_turns(room_id, banker_is_bot, initial_bankroll, remaining_bankroll, status) VALUES (?, 1, 5000, 5000, 'active')`, args: [normal.id] });
  await assert.rejects(withTransaction((tx) => updatePublicRoom(tx, normal.id, { bankerBankroll: 9000 })), /ကစားနေသော/);
  await db.execute({ sql: `UPDATE shan_banker_turns SET status = 'finished' WHERE room_id = ?`, args: [normal.id] });
  const retyped = await withTransaction((tx) => updatePublicRoom(tx, normal.id, { roomType: 'vip' }));
  assert.equal(retyped.room_type, 'vip');
  assert.equal(retyped.banker_bankroll, 5000);
  for (const id of [normal.id, vip.id]) {
    await db.execute({ sql: 'DELETE FROM shan_room_members WHERE room_id = ?', args: [id] });
    await db.execute({ sql: `UPDATE shan_rooms SET status = 'closed' WHERE id = ?`, args: [id] });
  }
});

test('local rotation starts the bot once when its turn arrives', async () => {
  const user = Number((await db.execute("SELECT id FROM users WHERE username = 'second'")).rows[0].id);
  // The house's own room: the bot takes the chair here when the rotation brings it round, and never
  // in a room a player opened for themselves (services/shan-room.js).
  const room = Number((await db.execute({ sql: "INSERT INTO shan_rooms(owner_id, kind) VALUES (?, 'public') RETURNING id", args: [user] })).rows[0].id);
  await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [room, user] });
  await db.execute({ sql: `INSERT INTO shan_banker_turns(room_id, banker_user_id, banker_is_bot, initial_bankroll, remaining_bankroll, hands_played, status) VALUES (?, ?, 0, 5000, 5000, 5, 'finished')`, args: [room, user] });
  const started = await withTransaction((tx) => startNextLocalBot(tx, room));
  assert.ok(started.turnId && started.handId);
  assert.equal((await db.execute({ sql: 'SELECT banker_is_bot FROM shan_banker_turns WHERE id = ?', args: [started.turnId] })).rows[0].banker_is_bot, 1);
  assert.equal(await withTransaction((tx) => startNextLocalBot(tx, room)), null);

  // The same table as a player's own room: the chair stays the players', so the bot is not started.
  const own = Number((await db.execute({ sql: 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', args: [user] })).rows[0].id);
  await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [own, user] });
  await db.execute({ sql: `INSERT INTO shan_banker_turns(room_id, banker_user_id, banker_is_bot, initial_bankroll, remaining_bankroll, hands_played, status) VALUES (?, ?, 0, 5000, 5000, 5, 'finished')`, args: [own, user] });
  assert.equal(await withTransaction((tx) => startNextLocalBot(tx, own)), null);
  await db.execute({ sql: 'DELETE FROM shan_room_members WHERE room_id = ?', args: [own] });
  await db.execute({ sql: "UPDATE shan_rooms SET status = 'closed' WHERE id = ?", args: [own] });
});

test('disconnected banker is replaced after fifteen seconds and remaining bankroll is returned', async () => {
  const ids = (await db.execute("SELECT id FROM users WHERE username IN ('first', 'second', 'outsider') ORDER BY id")).rows.map((row) => Number(row.id));
  const [player, banker, other] = ids;
  for (const id of ids) await db.execute({ sql: 'UPDATE users SET balance = 5000 WHERE id = ?', args: [id] });
  const room = Number((await db.execute({ sql: 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', args: [player] })).rows[0].id);
  for (const id of [player, banker]) await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [room, id] });
  const turn = await withTransaction((tx) => startHumanBanker(tx, { roomId: room, userId: banker, bankroll: 5000 }));
  await db.execute({ sql: `UPDATE shan_banker_turns SET rules_accepted_at = datetime('now') WHERE id = ?`, args: [turn.id] });
  const hand = await withTransaction((tx) => openNextHand(tx, turn.id));
  await withTransaction((tx) => holdBet(tx, { handId: hand.id, userId: player, stake: 500, requestId: 'offline_test_bet_0001' }));
  const c = (rank, suit) => ({ rank, suit });
  const state = { deck: [c('K', 'spades')], banker: [c('A', 'clubs'), c('2', 'diamonds')], players: [{ userId: player, cards: [c('4', 'hearts'), c('5', 'clubs')], stood: false }] };
  await db.execute({ sql: `UPDATE shan_hands SET status = 'playing', private_state = ? WHERE id = ?`, args: [JSON.stringify(state), hand.id] });
  await reconcileLocalDisconnects([player, other], 1000);
  await reconcileLocalDisconnects([player, other], 15999);
  assert.equal((await db.execute({ sql: 'SELECT banker_taken_over FROM shan_banker_turns WHERE id = ?', args: [turn.id] })).rows[0].banker_taken_over, 0);
  await reconcileLocalDisconnects([player, other], 16000);
  assert.equal((await db.execute({ sql: 'SELECT banker_taken_over FROM shan_banker_turns WHERE id = ?', args: [turn.id] })).rows[0].banker_taken_over, 1);
  const formerBankerView = (await request('GET', `/api/shan/rooms/${room}/game`, second)).body;
  assert.equal(formerBankerView.turn.banker_is_bot, true);
  assert.deepEqual(formerBankerView.hand.own_cards, []);
  await withTransaction(async (tx) => { await playerStand(tx, { handId: hand.id, userId: player }); await advanceBotIfReady(tx, hand.id); });
  const done = (await db.execute({ sql: 'SELECT status, forfeited_bankroll FROM shan_banker_turns WHERE id = ?', args: [turn.id] })).rows[0];
  assert.equal(done.status, 'finished');
  assert.equal(Number(done.forfeited_bankroll), 0);
  assert.equal(Number((await db.execute({ sql: 'SELECT balance FROM game_point_wallets WHERE user_id = ?', args: [banker] })).rows[0].balance), 4500);
  const resultView = (await request('GET', `/api/shan/rooms/${room}/game`, first)).body;
  assert.equal(resultView.turn, null);
  assert.equal(resultView.last_result.outcome, 'win');
  assert.equal(resultView.last_result.player_cards.length, 2);
  assert.ok(resultView.last_result.banker_cards.length >= 2);
});

test('banker returning before the deadline clears the disconnect timer', async () => {
  const ids = (await db.execute("SELECT id FROM users WHERE username IN ('first', 'second', 'outsider') ORDER BY id")).rows.map((row) => Number(row.id));
  const [banker, secondUser, thirdUser] = ids;
  await db.execute({ sql: 'UPDATE users SET balance = 5000 WHERE id = ?', args: [banker] });
  const room = Number((await db.execute({ sql: 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', args: [banker] })).rows[0].id);
  await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [room, banker] });
  const turn = await withTransaction((tx) => startHumanBanker(tx, { roomId: room, userId: banker, bankroll: 5000 }));
  await db.execute({ sql: `UPDATE shan_banker_turns SET rules_accepted_at = datetime('now') WHERE id = ?`, args: [turn.id] });
  await reconcileLocalDisconnects([secondUser, thirdUser], 200000);
  await reconcileLocalDisconnects(ids, 379999);
  const state = (await db.execute({ sql: 'SELECT disconnected_at_ms, banker_taken_over FROM shan_banker_turns WHERE id = ?', args: [turn.id] })).rows[0];
  assert.equal(state.disconnected_at_ms, null);
  assert.equal(state.banker_taken_over, 0);
  await db.execute({ sql: 'UPDATE shan_banker_turns SET disconnected_at_ms = ? WHERE id = ?', args: [200000, turn.id] });
  await resetLocalRecoveryGrace();
  await reconcileLocalDisconnects([secondUser, thirdUser], 500000);
  const afterRestart = (await db.execute({ sql: 'SELECT disconnected_at_ms, banker_taken_over FROM shan_banker_turns WHERE id = ?', args: [turn.id] })).rows[0];
  assert.equal(afterRestart.disconnected_at_ms, 500000);
  assert.equal(afterRestart.banker_taken_over, 0);
});

test('a player joining after a bet waits until the next hand', async () => {
  const firstId = Number((await db.execute("SELECT id FROM users WHERE username = 'first'")).rows[0].id);
  const secondId = Number((await db.execute("SELECT id FROM users WHERE username = 'second'")).rows[0].id);
  await db.execute({ sql: 'UPDATE users SET balance = 10000 WHERE id IN (?, ?)', args: [firstId, secondId] });
  const room = await request('POST', '/api/shan/rooms', first, {});
  const started = await request('POST', `/api/shan/local/rooms/${room.body.id}/bot`, first, {});
  const turn = started.body.turn;
  const hand = started.body.hand;
  assert.equal((await request('POST', `/api/shan/local/hands/${hand.id}/bets`, first, { stake: 5000, request_id: 'waiting_first_player_01' })).status, 400);
  assert.equal((await request('POST', `/api/shan/local/hands/${hand.id}/bets`, first, { stake: 500, request_id: 'waiting_first_player_02' })).status, 200);
  const invite = await request('POST', `/api/shan/rooms/${room.body.id}/invites`, first, { user_id: secondId });
  assert.equal((await request('POST', `/api/shan/invites/${invite.body.id}/respond`, second, { accept: true })).status, 200);
  const view = (await request('GET', `/api/shan/rooms/${room.body.id}/game`, second)).body;
  assert.equal(view.hand.wait_for_next_hand, true);
  const bet = { stake: 500, request_id: 'waiting_test_request_01' };
  assert.equal((await request('POST', `/api/shan/local/hands/${hand.id}/bets`, second, bet)).status, 400);
  await db.execute({ sql: `UPDATE shan_bets SET status = 'refunded' WHERE hand_id = ?`, args: [hand.id] });
  await db.execute({ sql: `UPDATE shan_hands SET status = 'settled' WHERE id = ?`, args: [hand.id] });
  await db.execute({ sql: 'UPDATE shan_banker_turns SET hands_played = 1 WHERE id = ?', args: [turn.id] });
  const next = await request('POST', `/api/shan/local/turns/${turn.id}/bot/next`, first, {});
  assert.equal((await request('POST', `/api/shan/local/hands/${next.body.id}/bets`, second, bet)).status, 200);
});

test('a player joining an empty betting phase can play immediately', async () => {
  const firstId = Number((await db.execute("SELECT id FROM users WHERE username = 'first'")).rows[0].id);
  const secondId = Number((await db.execute("SELECT id FROM users WHERE username = 'second'")).rows[0].id);
  await db.execute({ sql: 'UPDATE users SET balance = 10000 WHERE id IN (?, ?)', args: [firstId, secondId] });
  const room = await request('POST', '/api/shan/rooms', first, {});
  const turn = await request('POST', `/api/shan/local/rooms/${room.body.id}/banker`, first, { bankroll: 5000, accept_rules: true });
  const hand = await request('POST', `/api/shan/local/turns/${turn.body.id}/hands`, first, {});
  const invite = await request('POST', `/api/shan/rooms/${room.body.id}/invites`, first, { user_id: secondId });
  assert.equal((await request('POST', `/api/shan/invites/${invite.body.id}/respond`, second, { accept: true })).status, 200);
  const view = (await request('GET', `/api/shan/rooms/${room.body.id}/game`, second)).body;
  assert.equal(view.hand.wait_for_next_hand, false);
  assert.equal((await request('POST', `/api/shan/local/hands/${hand.body.id}/bets`, second, { stake: 500, request_id: 'empty_hand_test_bet_01' })).status, 200);
});

// Five hands make a game. When the fifth settles the turn is over, and the next game starts on the
// clock's next pass — with whoever joined while that last hand was running. The public room is the
// one the clock drives, so the game is played there.
test('the fifth hand ends the game and the next one starts with the new players', async () => {
  const [firstId, secondId] = [
    Number((await db.execute("SELECT id FROM users WHERE username = 'first'")).rows[0].id),
    Number((await db.execute("SELECT id FROM users WHERE username = 'second'")).rows[0].id),
  ];
  for (const id of [firstId, secondId]) await db.execute({ sql: 'UPDATE users SET balance = 80000 WHERE id = ?', args: [id] });
  try {
    const room = (await request('POST', '/api/shan/local/public-room/join', first, {})).body.id;
    // The bot banks every game in this room, so the next game needs nobody to accept the seat.
    // It is the room's own setting now, not one switch for the system (db/migrations/041).
    await db.execute({ sql: "UPDATE shan_rooms SET banker_mode = 'bot_only' WHERE id = ?", args: [room] });
    await db.execute({ sql: 'DELETE FROM shan_room_members WHERE room_id = ? AND user_id = ?', args: [room, secondId] });
    // Earlier tests may have left a game of their own in this room; close it so this one starts clean.
    await db.execute({ sql: "UPDATE shan_bets SET status = 'refunded' WHERE status = 'held' AND hand_id IN (SELECT h.id FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id WHERE t.room_id = ? AND t.status = 'active')", args: [room] });
    await db.execute({ sql: "UPDATE shan_hands SET status = 'settled', settled_at = datetime('now') WHERE status <> 'settled' AND turn_id IN (SELECT id FROM shan_banker_turns WHERE room_id = ? AND status = 'active')", args: [room] });
    await db.execute({ sql: "UPDATE shan_banker_turns SET status = 'finished', finished_at = datetime('now') WHERE room_id = ? AND status = 'active'", args: [room] });
    await reconcileLocalBotClock(Date.now() + 1000, Date.now());
    let game = (await request('GET', `/api/shan/rooms/${room}/game`, first)).body;
    assert.ok(game.turn?.banker_is_bot, 'the bot should be banking the public room');
    assert.ok(game.hand?.id, 'the bot turn should have opened a hand');
    // Jump to the last hand of the game instead of playing four random ones.
    await db.execute({ sql: 'UPDATE shan_banker_turns SET hands_played = 4 WHERE id = ?', args: [game.turn.id] });
    const turnId = game.turn.id;
    const fifth = game.hand.id;
    const stake = game.turn.minimum_bet;
    assert.equal((await request('POST', `/api/shan/local/hands/${fifth}/bets`, first, { stake, request_id: 'fifth_hand_bet_request_01' })).status, 200);

    // A player joins while that hand is running: they sit it out, as any late joiner does.
    const joined = await request('POST', '/api/shan/local/public-room/join', second, {});
    assert.equal(joined.status, 200);

    // Let the clock deal and finish the hand, acting for whoever is still to play.
    for (let step = 0; step < 8; step += 1) {
      await reconcileLocalBotClock(Date.now() + 40000, Date.now());
      game = (await request('GET', `/api/shan/rooms/${room}/game`, first)).body;
      if (game.hand?.id !== fifth) break;
      if (game.hand.status === 'settled') break;
      // The clock acts for an idle player too, so the seat may already be done by the time this
      // reads it; act only while the bet is still held and an action is offered.
      const actions = game.hand.available_actions ?? [];
      if (game.hand.my_bet?.status !== 'held' || actions.length === 0) continue;
      await request('POST', `/api/shan/local/hands/${fifth}/${actions.includes('stand') ? 'stand' : 'draw'}`, first, {});
    }
    assert.equal((await db.execute({ sql: 'SELECT status FROM shan_hands WHERE id = ?', args: [fifth] })).rows[0].status, 'settled');
    // Five hands played closes the turn; nothing else has to happen first.
    const closed = (await db.execute({ sql: 'SELECT status, hands_played FROM shan_banker_turns WHERE id = ?', args: [turnId] })).rows[0];
    assert.equal(closed.status, 'finished');
    assert.equal(Number(closed.hands_played), 5);

    // The next pass of the clock opens the new game at hand one.
    await reconcileLocalBotClock(Date.now() + 1000, Date.now());
    const next = (await request('GET', `/api/shan/rooms/${room}/game`, second)).body;
    assert.ok(next.turn && next.turn.id !== turnId, 'a new banker turn should have started');
    assert.equal(next.hand.number, 1);
    assert.equal(next.hand.wait_for_next_hand, false);
    // The player who joined during the last hand plays from this game's first hand.
    assert.equal((await request('POST', `/api/shan/local/hands/${next.hand.id}/bets`, second, { stake, request_id: 'new_game_bet_request_01' })).status, 200);
  } finally {
    // Leave the room banking the way the suite found it: by the rotation.
    await db.execute("UPDATE shan_rooms SET banker_mode = 'rotation' WHERE banker_mode = 'bot_only'");
  }
});

// A room is rented by the hour: the points are charged when it opens, the table is told how long is
// left, and the room closes itself when the time runs out — but never while a hand is in play.
test('a rented room is paid for by the hour and closes itself when the time is up', async () => {
  const firstId = Number((await db.execute("SELECT id FROM users WHERE username = 'first'")).rows[0].id);
  await db.execute({ sql: 'UPDATE users SET balance = 60000 WHERE id = ?', args: [firstId] });
  const points = async () => Number((await db.execute({ sql: 'SELECT balance FROM game_point_wallets WHERE user_id = ?', args: [firstId] })).rows[0].balance);
  const priceSetting = async (value) => db.execute({ sql: "INSERT OR REPLACE INTO settings(key, value) VALUES ('shan_room_hour_price', ?)", args: [String(value)] });
  const sqliteUtc = (at) => new Date(at).toISOString().slice(0, 19).replace('T', ' ');

  // Free rooms still have a timer and can be renewed without a charge.
  await priceSetting(0);
  const free = await request('POST', '/api/shan/rooms', first, {});
  assert.equal(free.status, 201);
  assert.ok(free.body.expires_at);
  assert.ok((await request('GET', `/api/shan/rooms/${free.body.id}`, first)).body.time_left_ms > 0);
  assert.ok((await request('GET', '/api/shan/rooms', first)).body
    .find((row) => row.id === free.body.id).time_left_ms > 0);
  await request('POST', `/api/shan/rooms/${free.body.id}/leave`, first, {});

  await priceSetting(1000);
  const before = await points();
  // The hours are checked against the admin's limit before anything is charged.
  assert.equal((await request('POST', '/api/shan/rooms', first, { hours: 99 })).status, 400);
  assert.equal(await points(), before);

  const rented = await request('POST', '/api/shan/rooms', first, { name: 'Rented', hours: 2 });
  assert.equal(rented.status, 201, JSON.stringify(rented.body));
  assert.equal(rented.body.paid_hours, 2);
  assert.equal(rented.body.paid_points, 2000);
  assert.ok(rented.body.expires_at);
  assert.equal(await points(), before - 2000);
  const entry = (await db.execute({ sql: "SELECT type, delta FROM game_point_transactions WHERE user_id = ? AND type = 'room' ORDER BY id DESC LIMIT 1", args: [firstId] })).rows[0];
  assert.equal(Number(entry.delta), -2000);

  // The table reads the time left off the room, against the server's own clock.
  const view = await request('GET', `/api/shan/rooms/${rented.body.id}`, first);
  assert.ok(view.body.time_left_ms > 0 && view.body.time_left_ms <= 2 * 60 * 60 * 1000);
  assert.ok(view.body.server_now_ms > 0);

  // The room list carries the same clock, so a player sees which of their rooms is nearly up
  // without opening it; a free room has none and says so with null.
  const listed = (await request('GET', '/api/shan/rooms', first)).body.find((row) => row.id === rented.body.id);
  assert.ok(listed.time_left_ms > 0 && listed.time_left_ms <= 2 * 60 * 60 * 1000);
  assert.ok(listed.server_now_ms > 0);
  assert.ok(listed.expires_at);

  // Time runs out while a hand is in play: the room stays open until that hand is settled.
  const room = rented.body.id;
  const turn = await withTransaction((tx) => startTestBotBanker(tx, { roomId: room, userId: firstId }));
  const hand = await withTransaction((tx) => openNextHand(tx, turn.id));
  const stake = (await request('GET', `/api/shan/rooms/${room}/game`, first)).body.turn.minimum_bet;
  await withTransaction((tx) => holdBet(tx, { handId: hand.id, userId: firstId, stake, requestId: 'rented_room_bet_req_01' }));
  await db.execute({ sql: "UPDATE shan_rooms SET expires_at = datetime('now', '-1 minute') WHERE id = ?", args: [room] });
  await reconcileLocalBotClock(Date.now(), Date.now());
  assert.equal((await db.execute({ sql: 'SELECT status FROM shan_rooms WHERE id = ?', args: [room] })).rows[0].status, 'open');
  // No new hand opens on borrowed time either.
  await assert.rejects(withTransaction((tx) => openNextHand(tx, turn.id)), /not found|not settled/i);

  // The hand ends; the next pass closes the room and hands the bankroll back.
  await db.execute({ sql: "UPDATE shan_bets SET status = 'refunded' WHERE hand_id = ?", args: [hand.id] });
  await db.execute({ sql: "UPDATE shan_hands SET status = 'settled', settled_at = datetime('now') WHERE id = ?", args: [hand.id] });
  await reconcileLocalBotClock(Date.now(), Date.now());
  const closed = (await db.execute({ sql: 'SELECT status FROM shan_rooms WHERE id = ?', args: [room] })).rows[0];
  assert.equal(closed.status, 'closed');
  assert.equal(Number((await db.execute({ sql: 'SELECT COUNT(*) AS n FROM shan_room_members WHERE room_id = ?', args: [room] })).rows[0].n), 0);
  assert.equal(Number((await db.execute({ sql: "SELECT COUNT(*) AS n FROM shan_banker_turns WHERE room_id = ? AND status = 'active'", args: [room] })).rows[0].n), 0);
  assert.equal((await request('GET', `/api/shan/rooms/${room}`, first)).status, 404);

  // The public room is never closed by the clock, whatever its expiry says.
  const publicRoom = (await request('POST', '/api/shan/local/public-room/join', first, {})).body.id;
  await db.execute({ sql: "UPDATE shan_rooms SET expires_at = ? WHERE id = ?", args: [sqliteUtc(Date.now() - 60000), publicRoom] });
  await reconcileLocalBotClock(Date.now(), Date.now());
  assert.equal((await db.execute({ sql: 'SELECT status FROM shan_rooms WHERE id = ?', args: [publicRoom] })).rows[0].status, 'open');
  await db.execute({ sql: 'UPDATE shan_rooms SET expires_at = NULL WHERE id = ?', args: [publicRoom] });
  await priceSetting(0);
});
