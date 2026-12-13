import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { applyLateUserColumns } from './helpers/late-user-columns.js';

const directory = mkdtempSync(join(tmpdir(), 'shan-online-recovery-'));
process.env.TURSO_DATABASE_URL = pathToFileURL(join(directory, 'online.db')).href;
delete process.env.TURSO_AUTH_TOKEN;
process.env.JWT_SECRET = 'isolated-online-recovery-secret';
const { db, withTransaction } = await import('../src/db.js');
const { startHumanBanker } = await import('../src/services/shan-banker.js');
const { openNextHand } = await import('../src/services/shan-hands.js');
const { holdBet } = await import('../src/services/shan-bets.js');
const { reconcileLocalDisconnects } = await import('../src/services/shan-local-recovery.js');
const { renewShanPresence } = await import('../src/services/shan-online-presence.js');
const { addLocalPublicBotBet } = await import('../src/services/shan-local-bot-player.js');
let bankerId, turnId, roomId;

before(async () => {
  for (const path of ['../db/schema.sql', '../db/seed.sql', '../db/migrations/030_shan_rooms.sql', '../db/migrations/031_shan_game_state.sql', '../db/migrations/032_shan_house_wallet.sql', '../db/migrations/033_shan_presence.sql', '../db/migrations/038_shan_room_time.sql', '../db/migrations/039_shan_room_kinds.sql', '../db/migrations/040_shan_banker_topup.sql', '../db/migrations/041_shan_room_banker_mode.sql']) {
    await db.executeMultiple(readFileSync(new URL(path, import.meta.url), 'utf8'));
  }
  await applyLateUserColumns(db);
  await db.execute({ sql: "INSERT INTO settings(key,value) VALUES ('shan_bot_settings',?)", args: [JSON.stringify({ bankroll: 30000, mode: 'auto', stand_at: 5, catch_enabled: true })] });
  const ids = [];
  for (let i = 0; i < 3; i++) {
    const row = (await db.execute({ sql: "INSERT INTO users(username, password_hash, role, name, balance) VALUES (?, 'unused', 'user', ?, 5000) RETURNING id", args: [`shared-recovery-${i}`, `shared-${i}`] })).rows[0];
    ids.push(Number(row.id));
  }
  bankerId = ids[0];
  roomId = Number((await db.execute({ sql: 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', args: [bankerId] })).rows[0].id);
  for (const id of ids) await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [roomId, id] });
  const turn = await withTransaction((tx) => startHumanBanker(tx, { roomId, userId: bankerId, bankroll: 5000 }));
  turnId = turn.id;
  await db.execute({ sql: "UPDATE shan_banker_turns SET rules_accepted_at = datetime('now') WHERE id = ?", args: [turnId] });
  await withTransaction((tx) => openNextHand(tx, turnId));
});
after(() => { db.close(); try { rmSync(directory, { recursive: true, force: true }); } catch {} });

test('shared presence prevents takeover and disconnected banker bankroll is returned once', async () => {
  const now = 1000000;
  // Being signed into the app is not enough: the banker must be in this room.
  await renewShanPresence(db, 'ws:lobby-only', bankerId, now + 300000);
  await reconcileLocalDisconnects([bankerId], now, { sharedPresence: true });
  let initial = (await db.execute({ sql: 'SELECT disconnected_at_ms FROM shan_banker_turns WHERE id = ?', args: [turnId] })).rows[0];
  assert.equal(Number(initial.disconnected_at_ms), now);
  await renewShanPresence(db, `room:${roomId}:${bankerId}`, bankerId, now + 300000);
  await reconcileLocalDisconnects([], now + 180000, { sharedPresence: true });
  let turn = (await db.execute({ sql: 'SELECT status, disconnected_at_ms, banker_taken_over FROM shan_banker_turns WHERE id = ?', args: [turnId] })).rows[0];
  assert.equal(turn.status, 'active');
  assert.equal(turn.disconnected_at_ms, null);
  await db.execute({ sql: 'DELETE FROM shan_presence_sessions WHERE user_id = ?', args: [bankerId] });
  await reconcileLocalDisconnects([], now + 200000, { sharedPresence: true });
  await reconcileLocalDisconnects([], now + 214999, { sharedPresence: true });
  turn = (await db.execute({ sql: 'SELECT status FROM shan_banker_turns WHERE id = ?', args: [turnId] })).rows[0];
  assert.equal(turn.status, 'active');
  await reconcileLocalDisconnects([], now + 215000, { sharedPresence: true });
  turn = (await db.execute({ sql: 'SELECT status, forfeited_bankroll FROM shan_banker_turns WHERE id = ?', args: [turnId] })).rows[0];
  assert.equal(turn.status, 'finished');
  assert.equal(Number(turn.forfeited_bankroll), 0);
  assert.equal(Number((await db.execute({ sql: 'SELECT balance FROM users WHERE id = ?', args: [bankerId] })).rows[0].balance), 5000);
  await reconcileLocalDisconnects([], now + 500000, { sharedPresence: true });
  assert.equal(Number((await db.execute('SELECT COUNT(*) AS n FROM shan_house_transactions')).rows[0].n), 0);
});

test('banker takeover plays a funded bot player and settles without stranding funds', async () => {
  await db.execute('UPDATE shan_house_wallet SET balance = 5000 WHERE id = 1');
  const id = Number((await db.execute("INSERT INTO users(username, password_hash, role, name, balance) VALUES ('shared-bot-banker', 'unused', 'user', 'banker', 5000) RETURNING id")).rows[0].id);
  // A room of the house's own: the bot sits down opposite in a public room, never in a room a
  // player opened for themselves (services/shan-room.js).
  const room = Number((await db.execute({
    sql: "INSERT INTO shan_rooms(owner_id, kind, room_type, banker_bankroll) VALUES (?, 'public', 'normal', 5000) RETURNING id",
    args: [id],
  })).rows[0].id);
  await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [room, id] });
  const turn = await withTransaction((tx) => startHumanBanker(tx, { roomId: room, userId: id, bankroll: 5000 }));
  await db.execute({ sql: "UPDATE shan_banker_turns SET rules_accepted_at = datetime('now') WHERE id = ?", args: [turn.id] });
  const hand = await withTransaction((tx) => openNextHand(tx, turn.id));
  await withTransaction((tx) => addLocalPublicBotBet(tx, hand.id, null));
  assert.equal(Number((await db.execute({ sql: 'SELECT COUNT(*) AS n FROM shan_bets WHERE hand_id = ?', args: [hand.id] })).rows[0].n), 1);
  await reconcileLocalDisconnects([], 2000000, { sharedPresence: true });
  await reconcileLocalDisconnects([], 2015000, { sharedPresence: true });
  const stored = (await db.execute({ sql: 'SELECT status FROM shan_banker_turns WHERE id = ?', args: [turn.id] })).rows[0];
  assert.equal(stored.status, 'finished');
  const house = Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id = 1')).rows[0].balance);
  const bankerBalance = Number((await db.execute({ sql: 'SELECT balance FROM users WHERE id = ?', args: [id] })).rows[0].balance);
  assert.equal(house + bankerBalance, 10000);
  const botId = Number((await db.execute("SELECT value FROM settings WHERE key = 'shan_local_funded_bot_player_id'")).rows[0].value);
  assert.equal(Number((await db.execute({ sql: 'SELECT balance FROM users WHERE id = ?', args: [botId] })).rows[0].balance), 0);
});

test('disconnected banker draws when 0–3 requires it and settles once', async () => {
  const banker = Number((await db.execute("INSERT INTO users(username,password_hash,role,name,balance) VALUES ('forced-banker','x','user','banker',5000) RETURNING id")).rows[0].id);
  const player = Number((await db.execute("INSERT INTO users(username,password_hash,role,name,balance) VALUES ('forced-player','x','user','player',5000) RETURNING id")).rows[0].id);
  const room = Number((await db.execute({ sql: 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', args: [banker] })).rows[0].id);
  for (const id of [banker, player]) await db.execute({ sql: 'INSERT INTO shan_room_members(room_id,user_id) VALUES (?,?)', args: [room, id] });
  const turn = await withTransaction((tx) => startHumanBanker(tx, { roomId: room, userId: banker, bankroll: 5000 }));
  await db.execute({ sql: "UPDATE shan_banker_turns SET rules_accepted_at = datetime('now') WHERE id = ?", args: [turn.id] });
  const hand = await withTransaction((tx) => openNextHand(tx, turn.id));
  await withTransaction((tx) => holdBet(tx, { handId: hand.id, userId: player, stake: 500, requestId: 'forced_banker_test_0001' }));
  const state = { deck: [{ rank: '2', suit: 'clubs' }], banker: [{ rank: 'A', suit: 'clubs' }, { rank: '9', suit: 'hearts' }], players: [{ userId: player, cards: [{ rank: '4', suit: 'clubs' }, { rank: '3', suit: 'diamonds' }], stood: true }] };
  await db.execute({ sql: "UPDATE shan_hands SET status = 'playing', private_state = ? WHERE id = ?", args: [JSON.stringify(state), hand.id] });
  await renewShanPresence(db, `room:${room}:${player}`, player, 4000000);
  await reconcileLocalDisconnects([], 3000000, { sharedPresence: true });
  await reconcileLocalDisconnects([], 3015000, { sharedPresence: true });
  const result = (await db.execute({ sql: 'SELECT status, private_state FROM shan_hands WHERE id = ?', args: [hand.id] })).rows[0];
  assert.equal(result.status, 'settled');
  assert.equal(JSON.parse(result.private_state).banker.length, 3);
  const stored = (await db.execute({ sql: 'SELECT status, forfeited_bankroll FROM shan_banker_turns WHERE id = ?', args: [turn.id] })).rows[0];
  assert.equal(stored.status, 'finished');
  assert.equal(stored.forfeited_bankroll, 0);
});
