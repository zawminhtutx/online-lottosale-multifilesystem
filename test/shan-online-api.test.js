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
const { mustDraw } = await import('../src/services/shan-actions.js');
let server, base, first, second, admin, firstId, secondId, adminId;
before(async () => {
  for (const path of ['../db/schema.sql', '../db/seed.sql', '../db/migrations/030_shan_rooms.sql', '../db/migrations/031_shan_game_state.sql', '../db/migrations/032_shan_house_wallet.sql', '../db/migrations/033_shan_presence.sql', '../db/migrations/034_game_points.sql', '../db/migrations/035_shan_minimum_points.sql', '../db/migrations/038_shan_room_time.sql', '../db/migrations/039_shan_room_kinds.sql', '../db/migrations/040_shan_banker_topup.sql', '../db/migrations/041_shan_room_banker_mode.sql']) {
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

// A phone at a live table reads this view every second. It carries the viewer's own points and the
// cash-out fee, so that second is one request and not two, and the purse can never be a round trip
// out of step with the table it is shown beside.
test('the table view carries the viewer own points and the cash-out fee', async () => {
  const roomId = Number((await db.execute({ sql: 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', args: [firstId] })).rows[0].id);
  await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [roomId, firstId] });
  await db.execute("INSERT OR REPLACE INTO settings(key,value) VALUES ('game_point_cashout_fee_percent','7')");
  const wallet = (await request('GET', '/api/game-wallet', first)).body;

  // Before any banker sits: the purse is there even when there is no turn and no hand to show.
  let game = (await request('GET', `/api/shan/rooms/${roomId}/game`, first)).body;
  assert.equal(game.turn, null);
  assert.equal(game.game_point_balance, wallet.balance);
  assert.equal(game.cashout_fee_percent, 7);

  // And with a hand on the table, where the room shows it beside the stakes.
  assert.equal((await request('POST', `/api/shan/rooms/${roomId}/banker`, first, { bankroll: 5000, accept_rules: true })).status, 201);
  game = (await request('GET', `/api/shan/rooms/${roomId}/game`, first)).body;
  assert.equal(game.hand.status, 'betting');
  // The banker's own bankroll has left the wallet by now, so it follows the wallet, not the opening figure.
  assert.equal(game.game_point_balance, (await request('GET', '/api/game-wallet', first)).body.balance);
  assert.equal(game.cashout_fee_percent, 7);
  // And what the banker has left to pay with, which the table shows beside their name.
  assert.equal(game.turn.remaining_bankroll, 5000);

  await db.execute({ sql: "UPDATE shan_banker_turns SET status = 'finished' WHERE room_id = ?", args: [roomId] });
  await db.execute({ sql: "UPDATE shan_rooms SET status = 'closed' WHERE id = ?", args: [roomId] });
  await db.execute({ sql: 'DELETE FROM shan_room_members WHERE room_id = ?', args: [roomId] });
  await db.execute("DELETE FROM settings WHERE key = 'game_point_cashout_fee_percent'");
});

test('online public human banker plays against a house-funded bot player', async () => {
  const roomId = Number((await db.execute({ sql: 'INSERT INTO shan_rooms(owner_id, banker_bankroll) VALUES (?, 5000) RETURNING id', args: [secondId] })).rows[0].id);
  await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [roomId, secondId] });
  await db.execute({ sql: "UPDATE settings SET value = ? WHERE key = 'shan_online_public_room'", args: [String(roomId)] });
  const beforeBalance = Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id = 1')).rows[0].balance);
  const turn = await request('POST', `/api/shan/rooms/${roomId}/banker`, second, { bankroll: 5000, accept_rules: true });
  assert.equal(turn.status, 201);
  let game = (await request('GET', `/api/shan/rooms/${roomId}/game`, second)).body;
  assert.equal(game.hand.status, 'betting');
  assert.equal(game.hand.bets.length, 1);
  assert.equal(game.hand.bets[0].is_bot, true);
  assert.equal(Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id = 1')).rows[0].balance), beforeBalance - 2500);
  assert.equal((await request('POST', `/api/shan/hands/${game.hand.id}/deal`, second, {})).status, 200);
  game = (await request('GET', `/api/shan/rooms/${roomId}/game`, second)).body;
  if (mustDraw(game.hand.own_cards)) assert.equal((await request('POST', `/api/shan/hands/${game.hand.id}/banker-draw`, second, {})).status, 200);
  const finished = await request('POST', `/api/shan/hands/${game.hand.id}/finish`, second, {});
  assert.equal(finished.status, 200);
  const botId = Number((await db.execute("SELECT value FROM settings WHERE key = 'shan_local_funded_bot_player_id'")).rows[0].value);
  assert.equal(Number((await db.execute({ sql: 'SELECT balance FROM users WHERE id = ?', args: [botId] })).rows[0].balance), 0);
});

// မတည်ငွေ ထပ်ထည့်မည်: a banker running low puts more behind the table without leaving the chair.
// The bettors' minimum bet is 10% of what the banker sat down with and a top-up leaves it there;
// the profit fee at the end is charged on winnings, never on the money the banker put in.
test('a banker tops the bankroll up mid-turn, and is charged no fee on what they put in', async () => {
  const roomId = Number((await db.execute({ sql: 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', args: [firstId] })).rows[0].id);
  await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [roomId, firstId] });
  const wallet = async (userId) =>
    Number((await db.execute({ sql: 'SELECT balance FROM game_point_wallets WHERE user_id = ?', args: [userId] })).rows[0].balance);
  const before = await wallet(firstId);
  const turn = await request('POST', `/api/shan/rooms/${roomId}/banker`, first, { bankroll: 5000, accept_rules: true });
  assert.equal(turn.status, 201);
  let game = (await request('GET', `/api/shan/rooms/${roomId}/game`, first)).body;
  assert.equal(game.turn.minimum_bet, 500);
  assert.equal(game.turn.topped_up, 0);
  assert.equal(game.turn.can_top_up, true);

  // A hand is open for betting, which is no reason to refuse: more money behind the table can only
  // help whoever is playing against it.
  assert.equal(game.hand.status, 'betting');
  const added = await request('POST', `/api/shan/turns/${turn.body.id}/bankroll`, first, { points: 3000 });
  assert.equal(added.status, 200);
  assert.deepEqual({ added: added.body.added, left: added.body.remaining_bankroll, extra: added.body.topped_up },
    { added: 3000, left: 8000, extra: 3000 });
  assert.equal(await wallet(firstId), before - 8000);
  game = (await request('GET', `/api/shan/rooms/${roomId}/game`, first)).body;
  assert.equal(game.turn.remaining_bankroll, 8000);
  assert.equal(game.turn.topped_up, 3000);
  assert.equal(game.turn.minimum_bet, 500); // untouched: the bettors were shown this one

  // Nobody puts money on somebody else's bankroll, and 49 points is not a top-up.
  assert.equal((await request('POST', `/api/shan/turns/${turn.body.id}/bankroll`, second, { points: 1000 })).status, 403);
  assert.equal((await request('POST', `/api/shan/turns/${turn.body.id}/bankroll`, first, { points: 49 })).status, 400);
  // In a ရိုးရိုး public room the admin's figure is the figure, so there is nothing to add to.
  await db.execute({ sql: "UPDATE shan_rooms SET kind = 'public', room_type = 'normal', banker_bankroll = 5000 WHERE id = ?", args: [roomId] });
  const fixed = await request('POST', `/api/shan/turns/${turn.body.id}/bankroll`, first, { points: 1000 });
  assert.equal(fixed.status, 400);
  assert.match(fixed.body.error, /အတိအကျ/);
  assert.equal((await request('GET', `/api/shan/rooms/${roomId}/game`, first)).body.turn.can_top_up, false);
  await db.execute({ sql: "UPDATE shan_rooms SET kind = 'private', room_type = 'vip', banker_bankroll = NULL WHERE id = ?", args: [roomId] });

  // Closing it: 8,000 went in and 9,000 is left, so the fee is 5% of the 1,000 won.
  await db.execute({ sql: 'UPDATE shan_banker_turns SET remaining_bankroll = 9000, hands_played = 5 WHERE id = ?', args: [turn.body.id] });
  // Five hands in and nothing left open: the hand that was dealt when the turn began is put to bed
  // here, bets and all, the way a played-out turn would leave it.
  await db.execute({ sql: 'DELETE FROM shan_bets WHERE hand_id IN (SELECT id FROM shan_hands WHERE turn_id = ?)', args: [turn.body.id] });
  await db.execute({ sql: "UPDATE shan_hands SET status = 'settled', settled_at = datetime('now') WHERE turn_id = ?", args: [turn.body.id] });
  const finished = await request('POST', `/api/shan/turns/${turn.body.id}/finish`, first, {});
  assert.equal(finished.status, 200);
  assert.deepEqual({ fee: finished.body.commission, back: finished.body.bankerReturn }, { fee: 50, back: 8950 });
  assert.equal(await wallet(firstId), before - 8000 + 8950);
  // A finished turn takes no more money.
  assert.equal((await request('POST', `/api/shan/turns/${turn.body.id}/bankroll`, first, { points: 500 })).status, 404);
  await db.execute({ sql: 'DELETE FROM shan_room_members WHERE room_id = ?', args: [roomId] });
  await db.execute({ sql: "UPDATE shan_rooms SET status = 'closed' WHERE id = ?", args: [roomId] });
});

// A room a player opens is theirs to run: no bot takes the chair in it and none sits down opposite.
// The one who opened it starts the game as banker with a stake of their own choosing, and asks whom
// they like to the table.
test("a player's own room has no bot, and its owner banks it with their own stake", async () => {
  const room = await request('POST', '/api/shan/rooms', first, { name: 'Friends room' });
  assert.equal(room.status, 201);
  assert.equal(room.body.name, 'Friends room');
  const mine = (await request('GET', '/api/shan/rooms', first)).body.find((row) => row.id === room.body.id);
  assert.equal(mine.name, 'Friends room');
  assert.equal(Boolean(mine.joined), true);

  // Nothing is going on in it until its owner starts something: no bot banker, no bot bettor.
  let game = (await request('GET', `/api/shan/rooms/${room.body.id}/game`, first)).body;
  assert.equal(game.turn, null);

  // The owner takes the chair, naming their own stake — 6,000, so the minimum bet is 600.
  const turn = await request('POST', `/api/shan/rooms/${room.body.id}/banker`, first, { bankroll: 6000, accept_rules: true });
  assert.equal(turn.status, 201, JSON.stringify(turn.body));
  game = (await request('GET', `/api/shan/rooms/${room.body.id}/game`, first)).body;
  assert.equal(game.turn.banker_is_bot, false);
  assert.equal(game.turn.banker_user_id, firstId);
  assert.equal(game.turn.minimum_bet, 600);
  assert.equal(game.hand.status, 'betting');
  assert.deepEqual(game.hand.bets, []); // nobody opposite, and no bot to make up the numbers

  // A friend is asked in, and plays the hand against them.
  const invite = await request('POST', `/api/shan/rooms/${room.body.id}/invites`, first, { user_id: secondId });
  assert.equal(invite.status, 201);
  assert.equal((await request('POST', `/api/shan/invites/${invite.body.id}/respond`, second, { accept: true })).status, 200);
  assert.equal((await request('POST', `/api/shan/rooms/${room.body.id}/close`, first, {})).status, 400); // somebody else is in it
  assert.equal((await request('POST', `/api/shan/rooms/${room.body.id}/close`, second, {})).status, 404); // and it is not theirs to shut
  assert.equal((await request('POST', `/api/shan/hands/${game.hand.id}/bets`, second, { stake: 600, request_id: 'own_room_bet_second_01' })).status, 200);
  assert.equal((await request('POST', `/api/shan/hands/${game.hand.id}/deal`, first, {})).status, 200);
  for (let step = 0; step < 4; step += 1) {
    const view = (await request('GET', `/api/shan/rooms/${room.body.id}/game`, second)).body;
    if (view.hand?.status !== 'playing') break;
    const actions = view.hand.available_actions;
    const action = actions.includes('stand') ? 'stand' : actions.includes('draw') ? 'draw' : null;
    if (!action) break;
    assert.equal((await request('POST', `/api/shan/hands/${view.hand.id}/${action}`, second, {})).status, 200);
  }
  const playedHandId = game.hand.id;
  const dealt = (await request('GET', `/api/shan/rooms/${room.body.id}/game`, first)).body;
  if (mustDraw(dealt.hand.own_cards)) assert.equal((await request('POST', `/api/shan/hands/${playedHandId}/banker-draw`, first, {})).status, 200);
  const finished = await request('POST', `/api/shan/hands/${playedHandId}/finish`, first, {});
  assert.equal(finished.status, 200, JSON.stringify(finished.body));
  assert.equal((await db.execute({ sql: 'SELECT status FROM shan_hands WHERE id = ?', args: [playedHandId] })).rows[0].status, 'settled');

  // The banker cannot walk out mid-turn, so the turn is played out first (five hands, here counted
  // in by hand as the other turn tests do).
  assert.equal((await request('POST', `/api/shan/rooms/${room.body.id}/leave`, first, {})).status, 400);
  await db.execute({ sql: 'UPDATE shan_banker_turns SET hands_played = 5 WHERE id = ?', args: [turn.body.id] });
  assert.equal((await request('POST', `/api/shan/turns/${turn.body.id}/finish`, first, {})).status, 200);

  // Both walk out, and the room is still there: it stands for the hours it was paid for, on the
  // list of the player who opened it and of the friend who was asked.
  for (const token of [second, first]) assert.equal((await request('POST', `/api/shan/rooms/${room.body.id}/leave`, token, {})).status, 200);
  assert.equal((await db.execute({ sql: 'SELECT status, owner_id FROM shan_rooms WHERE id = ?', args: [room.body.id] })).rows[0].status, 'open');
  assert.equal(Number((await db.execute({ sql: 'SELECT owner_id FROM shan_rooms WHERE id = ?', args: [room.body.id] })).rows[0].owner_id), firstId);
  const empty = (await request('GET', '/api/shan/rooms', first)).body.find((row) => row.id === room.body.id);
  assert.equal(Boolean(empty.joined), false);
  assert.equal(Number(empty.member_count), 0);
  assert.ok((await request('GET', '/api/shan/rooms', second)).body.some((row) => row.id === room.body.id));

  // And both can walk back in.
  assert.equal((await request('POST', `/api/shan/rooms/${room.body.id}/join`, second, {})).status, 200);
  assert.equal((await request('POST', `/api/shan/rooms/${room.body.id}/join`, first, {})).status, 200);
  assert.equal((await request('GET', `/api/shan/rooms/${room.body.id}`, first)).body.members.length, 2);
  // Private rooms are listed by name and can be joined by their room ID; an invitation is no
  // longer required once somebody knows that ID.
  const strangerRow = (await db.execute("INSERT INTO users(username, password_hash, role, name, balance) VALUES ('online-stranger', 'unused', 'user', 'stranger', 0) RETURNING id, role")).rows[0];
  const stranger = signToken(strangerRow);
  assert.equal((await request('POST', `/api/shan/rooms/${room.body.id}/join`, stranger, {})).status, 200);
  assert.equal((await request('GET', `/api/shan/rooms/${room.body.id}`, stranger)).status, 200);
  assert.ok((await request('GET', '/api/shan/rooms', stranger)).body.some((row) => row.id === room.body.id));
  for (const token of [stranger, second, first]) await request('POST', `/api/shan/rooms/${room.body.id}/leave`, token, {});
  assert.equal((await request('POST', `/api/shan/rooms/${room.body.id}/join`, first, {})).status, 200);
  assert.equal((await request('POST', `/api/shan/rooms/${room.body.id}/close`, first, {})).status, 200);
  assert.equal((await db.execute({ sql: 'SELECT status FROM shan_rooms WHERE id = ?', args: [room.body.id] })).rows[0].status, 'closed');
});

// Shutting a room of one's own: the owner's to shut, and nobody's money is left in it.
test('the owner shuts their own empty room, and the house keeps nothing of it', async () => {
  const beforeBalance = Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id = 1')).rows[0].balance);
  const room = await request('POST', '/api/shan/rooms', first, {});
  assert.equal(room.status, 201);
  // No bot banker was started for it, so there is no house bankroll to give back.
  assert.equal((await request('GET', `/api/shan/rooms/${room.body.id}/game`, first)).body.turn, null);
  assert.equal(Number((await db.execute({ sql: 'SELECT COUNT(*) AS n FROM shan_banker_turns WHERE room_id = ?', args: [room.body.id] })).rows[0].n), 0);
  assert.equal((await request('POST', `/api/shan/rooms/${room.body.id}/close`, first, {})).status, 200);
  assert.equal(Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id = 1')).rows[0].balance), beforeBalance);
  assert.equal((await request('POST', `/api/shan/rooms/${room.body.id}/leave`, first, {})).status, 404);
  assert.ok(!(await request('GET', '/api/shan/rooms', first)).body.some((row) => row.id === room.body.id));
});

test('solo bet remains visible before bot deals', async () => {
  await withTransaction((tx) => moveShanHouseFunds(tx, { requestId: 'solo_chip_delay_funding_01', type: 'deposit', amount: 30000, actorId: adminId, note: 'solo deal delay test' }));
  const roomId = await botRoom(first, 'Solo chip');
  const game = (await request('GET', `/api/shan/rooms/${roomId}/game`, first)).body;
  assert.equal(game.turn.banker_is_bot, true);
  assert.equal((await request('POST', `/api/shan/hands/${game.hand.id}/bets`, first, { stake: 3000, request_id: 'solo_chip_delay_bet_0001' })).status, 200);
  const bet = (await db.execute({ sql: 'SELECT created_at FROM shan_bets WHERE hand_id = ?', args: [game.hand.id] })).rows[0];
  const at = Date.parse(`${bet.created_at.replace(' ', 'T')}Z`);
  // The only seat has staked, so the betting window is over: two seconds to see the chip, then cards.
  await reconcileLocalBotClock(at + 1999, at, null);
  assert.equal((await request('GET', `/api/shan/rooms/${roomId}/game`, first)).body.hand.status, 'betting');
  await reconcileLocalBotClock(at + 2000, at, null);
  assert.notEqual((await request('GET', `/api/shan/rooms/${roomId}/game`, first)).body.hand.status, 'betting');
  await request('POST', `/api/shan/public-rooms/${roomId}/close`, admin, {});
});

// The betting window the admin sets (Game Room → လောင်းကြေး ထည့်ရမယ့် အချိန်). A seat that stakes
// nothing by the time it runs out is left out of the deal; a lone player who stakes nothing has no
// game to be dealt at all, so the game stops there and the seat is emptied. Coming back into the
// room is what earns another game.
const setBetSeconds = async (seconds) => {
  const current = (await request('GET', '/api/shan/room-settings', admin)).body;
  const saved = await request('PUT', '/api/shan/room-settings', admin, { ...current, options: undefined, bet_seconds: seconds });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.bet_seconds, seconds);
};

// A room of the house's own with a player walking into it. The bot banks public rooms and only
// public rooms: a room a player opened is theirs to run (services/shan-room.js), so every test
// about the bot opens one of these.
const botRoom = async (token, name = 'Bot ခန်း') => {
  const made = await request('POST', '/api/shan/public-rooms', admin, { name, room_type: 'vip' });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const joined = await request('POST', `/api/shan/lobby/${made.body.id}/join`, token, {});
  assert.equal(joined.status, 200, JSON.stringify(joined.body));
  return made.body.id;
};

// The admin's rooms, over the wire: it opens them, the players walk in with no invitation, and the
// admin shuts them again. A player's own room stays private and invitation-only.
test('the admin opens public rooms players walk into, and shuts them again', async () => {
  assert.equal((await request('POST', '/api/shan/public-rooms', first, { room_type: 'vip' })).status, 403);
  await withTransaction((tx) => moveShanHouseFunds(tx, { requestId: 'public_rooms_funding_01', type: 'deposit', amount: 40000, actorId: adminId, note: 'public rooms test' }));

  const vip = await request('POST', '/api/shan/public-rooms', admin, { name: 'VIP ခန်း', room_type: 'vip' });
  assert.equal(vip.status, 201, JSON.stringify(vip.body));
  assert.equal(vip.body.banker_bankroll, null);
  const normal = await request('POST', '/api/shan/public-rooms', admin, { name: 'ရိုးရိုး ခန်း', room_type: 'normal', banker_bankroll: 5000 });
  assert.equal(normal.status, 201, JSON.stringify(normal.body));
  assert.equal(normal.body.banker_bankroll, 5000);
  // A normal room has to name a bankroll, and a VIP room must not name one.
  assert.equal((await request('POST', '/api/shan/public-rooms', admin, { room_type: 'normal' })).status, 400);
  assert.equal((await request('POST', '/api/shan/public-rooms', admin, { room_type: 'vip', banker_bankroll: 5000 })).status, 400);

  // Both are in the lobby every player is offered, with their type and their seats.
  const lobby = (await request('GET', '/api/shan/lobby', first)).body;
  assert.equal(lobby.filter((room) => [vip.body.id, normal.body.id].includes(room.id)).length, 2);
  const listed = lobby.find((room) => room.id === normal.body.id);
  assert.equal(listed.room_type, 'normal');
  assert.equal(listed.seats_left, 6);
  assert.equal(listed.name, 'ရိုးရိုး ခန်း');

  // Walking in: no invitation, and the house bot banks it on the admin's figure.
  const joined = await request('POST', `/api/shan/lobby/${normal.body.id}/join`, first, {});
  assert.equal(joined.status, 200, JSON.stringify(joined.body));
  assert.equal((await request('GET', `/api/shan/rooms/${normal.body.id}`, first)).status, 200);
  const game = (await request('GET', `/api/shan/rooms/${normal.body.id}/game`, first)).body;
  assert.equal(game.turn.banker_is_bot, true);
  assert.equal(game.turn.remaining_bankroll, 5000);
  // That figure is the banker's for whoever sits down, so a player cannot name their own here.
  assert.equal((await request('POST', `/api/shan/rooms/${normal.body.id}/banker`, first, { bankroll: 9000, accept_rules: true })).status, 400);

  // Editing a room, as the dashboard's ကစားခန်းများ page does it: a name, a type, a figure. Nobody is at
  // the VIP room, so all three go through; a blank name clears it.
  const edited = await request('PATCH', `/api/shan/public-rooms/${vip.body.id}`, admin,
    { name: 'VIP ၁', room_type: 'normal', banker_bankroll: 8000 });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  assert.equal(edited.body.name, 'VIP ၁');
  assert.equal(edited.body.room_type, 'normal');
  assert.equal(edited.body.banker_bankroll, 8000);
  const backToVip = await request('PATCH', `/api/shan/public-rooms/${vip.body.id}`, admin, { room_type: 'vip' });
  assert.equal(backToVip.body.banker_bankroll, null, 'a VIP room keeps no figure fixed by the house');
  assert.equal((await request('PATCH', `/api/shan/public-rooms/${vip.body.id}`, admin, { name: '' })).body.name, null);
  // Editing is the admin's alone, and a room mid-game keeps the figures the players sat down on.
  assert.equal((await request('PATCH', `/api/shan/public-rooms/${vip.body.id}`, first, { room_type: 'normal', banker_bankroll: 5000 })).status, 403);
  assert.equal((await request('PATCH', `/api/shan/public-rooms/${normal.body.id}`, admin, { banker_bankroll: 7000 })).status, 400);
  assert.equal((await request('GET', '/api/shan/public-rooms', admin)).body.find((room) => room.id === normal.body.id).banker_bankroll, 5000);

  // Shutting it is the admin's alone, and it leaves the lobby with the player shown out.
  assert.equal((await request('POST', `/api/shan/public-rooms/${normal.body.id}/close`, first, {})).status, 403);
  assert.equal((await request('POST', `/api/shan/public-rooms/${normal.body.id}/close`, admin, {})).status, 200);
  assert.equal((await request('GET', `/api/shan/rooms/${normal.body.id}`, first)).status, 404);
  assert.equal((await request('GET', '/api/shan/lobby', first)).body.some((room) => room.id === normal.body.id), false);
  assert.equal((await request('POST', `/api/shan/public-rooms/${vip.body.id}/close`, admin, {})).status, 200);
});

test('a lone player who stakes nothing inside the betting window loses the seat', async () => {
  await withTransaction((tx) => moveShanHouseFunds(tx, { requestId: 'idle_bettor_funding_0001', type: 'deposit', amount: 30000, actorId: adminId, note: 'idle bettor test' }));
  await setBetSeconds(10);
  const roomId = await botRoom(first, 'Idle seat');
  const game = (await request('GET', `/api/shan/rooms/${roomId}/game`, first)).body;
  assert.equal(game.hand.status, 'betting');
  const opened = (await db.execute({ sql: 'SELECT created_at FROM shan_hands WHERE id = ?', args: [game.hand.id] })).rows[0];
  const at = Date.parse(`${opened.created_at.replace(' ', 'T')}Z`);
  // The player is given the window, and told when it ends — the countdown at the table.
  assert.ok((await request('GET', `/api/shan/rooms/${roomId}/game`, first)).body.hand.auto_deal_at >= at + 10000);
  await reconcileLocalBotClock(at + 9999, at, null);
  assert.equal(Number((await db.execute({ sql: 'SELECT COUNT(*) AS n FROM shan_room_members WHERE room_id = ?', args: [roomId] })).rows[0].n), 1);
  assert.equal((await db.execute({ sql: 'SELECT status FROM shan_hands WHERE id = ?', args: [game.hand.id] })).rows[0].status, 'betting');

  // The window runs out with nothing staked: the seat is emptied and the game stops with it.
  await reconcileLocalBotClock(at + 10000, at, null);
  assert.equal(Number((await db.execute({ sql: 'SELECT COUNT(*) AS n FROM shan_room_members WHERE room_id = ? AND user_id = ?', args: [roomId, firstId] })).rows[0].n), 0);
  assert.equal((await db.execute({ sql: 'SELECT status FROM shan_banker_turns WHERE id = ?', args: [game.turn.id] })).rows[0].status, 'finished');
  assert.equal((await db.execute({ sql: 'SELECT status FROM shan_hands WHERE id = ?', args: [game.hand.id] })).rows[0].status, 'settled');
  // The room is the house's, so it stays open for whoever comes next — and the game is out of
  // reach until somebody does.
  assert.equal((await db.execute({ sql: 'SELECT status FROM shan_rooms WHERE id = ?', args: [roomId] })).rows[0].status, 'open');
  assert.equal((await request('GET', `/api/shan/rooms/${roomId}/game`, first)).status, 404);
  // Coming back in is what earns another game — and the chair has gone round to the player, the
  // bot having had its turn, so the next game is theirs to open with a stake of their own.
  assert.equal((await request('POST', `/api/shan/lobby/${roomId}/join`, first, {})).status, 200);
  const back = (await request('GET', `/api/shan/rooms/${roomId}/game`, first)).body;
  assert.equal(back.turn, null);
  assert.equal(back.next_banker.user_id, firstId);
  assert.equal(back.next_banker.is_bot, false);
  await request('POST', `/api/shan/public-rooms/${roomId}/close`, admin, {});
});

// A room a player opened is theirs: nothing empties it and nothing closes it while its hours run,
// so the friend they asked still has somewhere to walk into when they answer.
test('a room of their own waits for the player who opened it, and for whoever they asked', async () => {
  await setBetSeconds(10);
  const room = (await request('POST', '/api/shan/rooms', first, { name: 'Waiting room' })).body;
  const invite = await request('POST', `/api/shan/rooms/${room.id}/invites`, first, { username: 'online-second' });
  assert.equal(invite.status, 201, JSON.stringify(invite.body));

  // Nothing is dealt in it — no bot banker — so there is no betting window to run out of, and the
  // clock passing over it changes nothing.
  assert.equal((await request('GET', `/api/shan/rooms/${room.id}/game`, first)).body.turn, null);
  await reconcileLocalBotClock(Date.now() + 600000, Date.now(), null);
  assert.equal((await db.execute({ sql: 'SELECT status FROM shan_rooms WHERE id = ?', args: [room.id] })).rows[0].status, 'open');
  assert.ok((await request('GET', '/api/shan/rooms', first)).body.some((row) => row.id === room.id));
  assert.ok((await request('GET', '/api/shan/invites', second)).body.some((row) => row.id === invite.body.id));

  // Even with the owner out of it, the room stands and the invitation with it.
  assert.equal((await request('POST', `/api/shan/rooms/${room.id}/leave`, first, {})).status, 200);
  await reconcileLocalBotClock(Date.now() + 600000, Date.now(), null);
  assert.equal((await db.execute({ sql: 'SELECT status FROM shan_rooms WHERE id = ?', args: [room.id] })).rows[0].status, 'open');
  assert.ok((await request('GET', '/api/shan/rooms', first)).body.some((row) => row.id === room.id));
  assert.equal((await request('POST', `/api/shan/invites/${invite.body.id}/respond`, second, { accept: true })).status, 200);
  assert.equal((await request('GET', `/api/shan/rooms/${room.id}`, second)).body.members.length, 1);
  for (const token of [second, first]) await request('POST', `/api/shan/rooms/${room.id}/leave`, token, {});
  await request('POST', `/api/shan/rooms/${room.id}/join`, first, {});
  assert.equal((await request('POST', `/api/shan/rooms/${room.id}/close`, first, {})).status, 200);
});

test('at a table of two, the seat that stakes nothing is skipped and kept', async () => {
  await setBetSeconds(10);
  const roomId = await botRoom(first, 'Two seats');
  assert.equal((await request('POST', `/api/shan/lobby/${roomId}/join`, second, {})).status, 200);
  const game = (await request('GET', `/api/shan/rooms/${roomId}/game`, first)).body;
  assert.equal(game.hand.status, 'betting');
  assert.equal((await request('POST', `/api/shan/hands/${game.hand.id}/bets`, first, { stake: 3000, request_id: 'idle_table_bet_000001' })).status, 200);
  const bet = (await db.execute({ sql: 'SELECT created_at FROM shan_bets WHERE hand_id = ? ORDER BY id LIMIT 1', args: [game.hand.id] })).rows[0];
  const at = Date.parse(`${bet.created_at.replace(' ', 'T')}Z`);
  try {
    await reconcileLocalBotClock(at + 10000, at, null);
    // Dealt with the one stake on the table — the cards decide whether it is still in play or
    // already settled in the same pass — and the seat that staked nothing sat the hand out and kept
    // its place: only a lone player who stakes nothing is shown the door.
    assert.notEqual((await db.execute({ sql: 'SELECT status FROM shan_hands WHERE id = ?', args: [game.hand.id] })).rows[0].status, 'betting');
    assert.equal(Number((await db.execute({ sql: 'SELECT COUNT(*) AS n FROM shan_room_members WHERE room_id = ? AND user_id = ?', args: [roomId, secondId] })).rows[0].n), 1);
  } finally {
    // Leave the table as it was found, whatever the cards did: hand settled, turn closed, window
    // back to its default, so the suite's own game-mode switch is not held open by this table.
    await db.execute({ sql: "UPDATE shan_bets SET status = 'refunded' WHERE hand_id = ? AND status = 'held'", args: [game.hand.id] });
    await db.execute({ sql: "UPDATE shan_hands SET status = 'settled', settled_at = datetime('now') WHERE id = ?", args: [game.hand.id] });
    await db.execute({ sql: "UPDATE shan_banker_turns SET status = 'finished' WHERE id = ?", args: [game.turn.id] });
    await db.execute("DELETE FROM settings WHERE key = 'shan_bet_seconds'");
  }
});

// A table seats six — six players, or five beside the house bot when it takes a seat (the bot deals
// from the dealer's chair and costs nobody a place). The seventh is turned away rather than seated
// where the table cannot show them (src/services/shan-room.js).
test('a table seats six, and the seventh player is turned away', async () => {
  const room = (await request('POST', '/api/shan/public-room/join', first, {})).body.id;
  assert.ok(room);
  const extras = [];
  const newPlayer = async (name) => {
    const row = (await db.execute({ sql: `INSERT INTO users(username, password_hash, role, name, balance)
      VALUES (?, 'unused', 'user', ?, 20000) RETURNING id, role`, args: [name, name] })).rows[0];
    extras.push(Number(row.id));
    return row;
  };
  try {
    const seated = Number((await db.execute({ sql: 'SELECT COUNT(*) AS n FROM shan_room_members WHERE room_id = ?', args: [room] })).rows[0].n);
    for (let index = seated; index < 6; index++) {
      const row = await newPlayer(`seat-taker-${index}`);
      await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [room, Number(row.id)] });
    }
    assert.equal(Number((await db.execute({ sql: 'SELECT COUNT(*) AS n FROM shan_room_members WHERE room_id = ?', args: [room] })).rows[0].n), 6);

    const latecomer = signToken(await newPlayer('seat-latecomer'));
    const seventh = await request('POST', '/api/shan/public-room/join', latecomer, {});
    assert.equal(seventh.status, 400, JSON.stringify(seventh.body));
    assert.match(seventh.body.error, /ပြည့်/);
    assert.equal(Number((await db.execute({ sql: 'SELECT COUNT(*) AS n FROM shan_room_members WHERE room_id = ?', args: [room] })).rows[0].n), 6);
    // Somebody already seated keeps their seat, however many times they come back to it.
    assert.equal((await request('POST', '/api/shan/public-room/join', first, {})).status, 200);
  } finally {
    for (const userId of extras) {
      await db.execute({ sql: 'DELETE FROM shan_room_members WHERE room_id = ? AND user_id = ?', args: [room, userId] });
      await db.execute({ sql: 'DELETE FROM users WHERE id = ?', args: [userId] });
    }
  }
});

// A human banker is never allowed to hold the table up. Betting closes at the window the admin set
// and the hand is dealt for them; once every player has acted, their own move gets that same window
// and the house takes the chair when it runs out — the path a disconnected banker already took, so
// their bankroll goes back less the usual fee and the rotation carries on.
test('a human banker who keeps the table waiting is stood in for', async () => {
  const previousRoom = (await db.execute("SELECT value FROM settings WHERE key = 'shan_online_public_room'")).rows[0]?.value;
  await withTransaction((tx) => moveShanHouseFunds(tx, { requestId: 'idle_banker_funding_001', type: 'deposit', amount: 30000, actorId: adminId, note: 'idle banker test' }));
  const roomId = Number((await db.execute({ sql: 'INSERT INTO shan_rooms(owner_id, banker_bankroll) VALUES (?, 5000) RETURNING id', args: [secondId] })).rows[0].id);
  await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [roomId, secondId] });
  await db.execute({ sql: "UPDATE settings SET value = ? WHERE key = 'shan_online_public_room'", args: [String(roomId)] });
  try {
    const turn = await request('POST', `/api/shan/rooms/${roomId}/banker`, second, { bankroll: 5000, accept_rules: true });
    assert.equal(turn.status, 201);
    const game = (await request('GET', `/api/shan/rooms/${roomId}/game`, second)).body;
    assert.equal(game.hand.status, 'betting');
    assert.equal(game.hand.bets.length, 1); // the house bot took the seat opposite

    // The banker never deals. There is nobody left to wait for — the house bot opposite has staked
    // and the banker does not stake — so the clock deals the hand for them two seconds later.
    const opened = (await db.execute({ sql: 'SELECT created_at FROM shan_hands WHERE id = ?', args: [game.hand.id] })).rows[0];
    const at = Date.parse(`${opened.created_at.replace(' ', 'T')}Z`);
    const lastBet = (await db.execute({ sql: "SELECT MAX(created_at) AS at FROM shan_bets WHERE hand_id = ? AND status = 'held'", args: [game.hand.id] })).rows[0].at;
    const betAt = Date.parse(`${lastBet.replace(' ', 'T')}Z`);
    await reconcileLocalBotClock(betAt + 1999, at, null);
    assert.equal((await db.execute({ sql: 'SELECT status FROM shan_hands WHERE id = ?', args: [game.hand.id] })).rows[0].status, 'betting');
    await reconcileLocalBotClock(betAt + 2000, at, null);
    assert.equal((await db.execute({ sql: 'SELECT status FROM shan_hands WHERE id = ?', args: [game.hand.id] })).rows[0].status, 'playing');

    // The bot player opposite takes its move on the next pass, which leaves the banker's own.
    await reconcileLocalBotClock(at + 30001, at, null);
    const state = JSON.parse((await db.execute({ sql: 'SELECT private_state FROM shan_hands WHERE id = ?', args: [game.hand.id] })).rows[0].private_state);
    assert.ok(Number.isSafeInteger(state.bankerDeadlineMs), 'the banker is on the clock now');
    assert.equal(state.actionTurnUserId, null);

    // And the banker sits on their hands until it runs out.
    await reconcileLocalBotClock(state.bankerDeadlineMs - 1, at, null);
    assert.equal((await db.execute({ sql: 'SELECT banker_taken_over FROM shan_banker_turns WHERE id = ?', args: [turn.body.id] })).rows[0].banker_taken_over, 0);
    await reconcileLocalBotClock(state.bankerDeadlineMs, at, null);
    const closed = (await db.execute({ sql: 'SELECT status, banker_taken_over FROM shan_banker_turns WHERE id = ?', args: [turn.body.id] })).rows[0];
    assert.equal(Number(closed.banker_taken_over), 1);
    assert.equal(closed.status, 'finished');
    assert.equal((await db.execute({ sql: 'SELECT status FROM shan_hands WHERE id = ?', args: [game.hand.id] })).rows[0].status, 'settled');
  } finally {
    await db.execute({ sql: "UPDATE shan_banker_turns SET status = 'finished' WHERE room_id = ? AND status = 'active'", args: [roomId] });
    await db.execute({ sql: 'DELETE FROM shan_room_members WHERE room_id = ?', args: [roomId] });
    await db.execute({ sql: `UPDATE shan_rooms SET status = 'closed' WHERE id = ?`, args: [roomId] });
    if (previousRoom !== undefined) await db.execute({ sql: "UPDATE settings SET value = ? WHERE key = 'shan_online_public_room'", args: [previousRoom] });
  }
});

// The next banker's seat is theirs to take, but not to sit on: the room would otherwise hold with no
// hand at all. The seat is held for the move window, and then the house banks the next game and the
// rotation carries on past them (shan-local-clock.js).
test('a seat the next banker never takes passes to the house', async () => {
  const previousRoom = (await db.execute("SELECT value FROM settings WHERE key = 'shan_online_public_room'")).rows[0]?.value;
  await withTransaction((tx) => moveShanHouseFunds(tx, { requestId: 'empty_seat_funding_0001', type: 'deposit', amount: 60000, actorId: adminId, note: 'unclaimed banker seat test' }));
  const roomId = Number((await db.execute({ sql: 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', args: [firstId] })).rows[0].id);
  for (const userId of [firstId, secondId]) {
    await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [roomId, userId] });
  }
  await db.execute({ sql: "UPDATE settings SET value = ? WHERE key = 'shan_online_public_room'", args: [String(roomId)] });
  try {
    // A bot's game has just ended, so the rotation offers the seat to a player.
    const done = (await db.execute({ sql: `INSERT INTO shan_banker_turns(room_id, banker_user_id, banker_is_bot, initial_bankroll,
      remaining_bankroll, hands_played, status, finished_at) VALUES (?, NULL, 1, 5000, 5000, 5, 'finished', datetime('now'))
      RETURNING id, finished_at`, args: [roomId] })).rows[0];
    const at = Date.parse(`${done.finished_at.replace(' ', 'T')}Z`);
    assert.equal((await request('GET', `/api/shan/rooms/${roomId}/game`, first)).body.next_banker.user_id, firstId);

    // Their seat is held for the window: nothing is dealt over their head.
    await reconcileLocalBotClock(at + 29999, at, null);
    assert.equal(Number((await db.execute({ sql: "SELECT COUNT(*) AS n FROM shan_banker_turns WHERE room_id = ? AND status = 'active'", args: [roomId] })).rows[0].n), 0);

    // They never sit down, so the house banks and the table plays on.
    await reconcileLocalBotClock(at + 30000, at, null);
    const started = (await db.execute({ sql: "SELECT id, banker_is_bot FROM shan_banker_turns WHERE room_id = ? AND status = 'active'", args: [roomId] })).rows[0];
    assert.ok(started, 'the house should have taken the seat');
    assert.equal(Number(started.banker_is_bot), 1);
    assert.equal((await request('GET', `/api/shan/rooms/${roomId}/game`, first)).body.hand.status, 'betting');
  } finally {
    await db.execute({ sql: "UPDATE shan_banker_turns SET status = 'finished' WHERE room_id = ? AND status = 'active'", args: [roomId] });
    await db.execute({ sql: 'DELETE FROM shan_room_members WHERE room_id = ?', args: [roomId] });
    await db.execute({ sql: `UPDATE shan_rooms SET status = 'closed' WHERE id = ?`, args: [roomId] });
    if (previousRoom !== undefined) await db.execute({ sql: "UPDATE settings SET value = ? WHERE key = 'shan_online_public_room'", args: [previousRoom] });
  }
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

    // A hand mid-play is live whether or not a stake is still held on it.
    await db.execute("UPDATE shan_bets SET status = 'refunded' WHERE status = 'held'");
    await db.execute({ sql: "UPDATE shan_hands SET status = 'playing' WHERE id = ?", args: [hand.id] });
    assert.equal((await state()).busy, true);
    assert.equal((await request('POST', '/api/shan/game-mode/disable', admin, {})).status, 400);

    // A hand still waiting for its first bet holds nothing, though: one left behind by a clock that
    // stopped must not hold the game open for good. It closes, and that hand is settled away with
    // it, so the next one is dealt fresh when the game is opened again.
    await db.execute({ sql: "UPDATE shan_hands SET status = 'betting', settled_at = NULL WHERE id = ?", args: [hand.id] });
    assert.equal((await state()).busy, false);
    const shut = await request('POST', '/api/shan/game-mode/disable', admin, {});
    assert.equal(shut.status, 200, JSON.stringify(shut.body));
    assert.equal((await state()).enabled, false);
    assert.equal((await db.execute({ sql: 'SELECT status FROM shan_hands WHERE id = ?', args: [hand.id] })).rows[0].status, 'settled');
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
