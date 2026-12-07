import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { applyLateUserColumns } from './helpers/late-user-columns.js';

const directory = mkdtempSync(join(tmpdir(), 'shan-online-public-'));
process.env.TURSO_DATABASE_URL = pathToFileURL(join(directory, 'public.db')).href;
delete process.env.TURSO_AUTH_TOKEN;
process.env.JWT_SECRET = 'isolated-public-test-secret';
const { db, withTransaction } = await import('../src/db.js');
const { joinOnlinePublicRoom, startOnlinePublicBotIfNeeded, advanceOnlineSoloBotAfterBet } = await import('../src/services/shan-online-public.js');
const { moveShanHouseFunds } = await import('../src/services/shan-house-wallet.js');
const { holdBet } = await import('../src/services/shan-bets.js');
let owner, other, admin;
before(async () => {
  for (const path of ['../db/schema.sql', '../db/seed.sql', '../db/migrations/030_shan_rooms.sql', '../db/migrations/031_shan_game_state.sql', '../db/migrations/032_shan_house_wallet.sql', '../db/migrations/038_shan_room_time.sql', '../db/migrations/039_shan_room_kinds.sql', '../db/migrations/040_shan_banker_topup.sql', '../db/migrations/041_shan_room_banker_mode.sql']) {
    await db.executeMultiple(readFileSync(new URL(path, import.meta.url), 'utf8'));
  }
  await applyLateUserColumns(db);
  const ids = [];
  for (const role of ['user', 'user', 'admin']) {
    const i = ids.length;
    const row = (await db.execute({ sql: "INSERT INTO users(username, password_hash, role, name, balance) VALUES (?, 'unused', ?, ?, 20000) RETURNING id", args: [`online-public-${i}`, role, role] })).rows[0];
    ids.push(Number(row.id));
  }
  [owner, other, admin] = ids;
  await db.execute({ sql: "INSERT INTO settings(key,value) VALUES ('shan_bot_settings',?)", args: [JSON.stringify({ bankroll: 30000, mode: 'auto', stand_at: 5, catch_enabled: true })] });
});
after(() => { db.close(); try { rmSync(directory, { recursive: true, force: true }); } catch {} });

test('online public building blocks use funded bot money and admit late players next hand', async () => {
  const room = await withTransaction((tx) => joinOnlinePublicRoom(tx, owner));
  assert.equal((await db.execute('SELECT COUNT(*) AS n FROM shan_banker_turns')).rows[0].n, 0);
  await withTransaction((tx) => moveShanHouseFunds(tx, { requestId: 'online_public_funding_01', type: 'deposit', amount: 30000, actorId: admin, note: 'test' }));
  const turn = await withTransaction((tx) => startOnlinePublicBotIfNeeded(tx, room.id, { first: true }));
  assert.ok(turn?.handId);
  assert.equal(Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id = 1')).rows[0].balance), 0);
  await withTransaction((tx) => holdBet(tx, { handId: turn.handId, userId: owner, stake: 3000, requestId: 'online_public_bet_0001' }));
  assert.equal((await withTransaction((tx) => joinOnlinePublicRoom(tx, other))).id, room.id);
  const member = (await db.execute({ sql: 'SELECT wait_for_hand_id FROM shan_room_members WHERE room_id = ? AND user_id = ?', args: [room.id, other] })).rows[0];
  assert.equal(Number(member.wait_for_hand_id), turn.handId);
  assert.equal(await withTransaction((tx) => advanceOnlineSoloBotAfterBet(tx, turn.handId)), false);
  await db.execute({ sql: 'DELETE FROM shan_room_members WHERE room_id = ? AND user_id = ?', args: [room.id, other] });
  assert.equal(await withTransaction((tx) => advanceOnlineSoloBotAfterBet(tx, turn.handId)), true);
  const hand = (await db.execute({ sql: 'SELECT status FROM shan_hands WHERE id = ?', args: [turn.handId] })).rows[0];
  assert.ok(['playing', 'settled'].includes(hand.status));
});
