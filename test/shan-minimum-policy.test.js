import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createClient } from '@libsql/client';
import { applyLateUserColumns } from './helpers/late-user-columns.js';

const directory = mkdtempSync(join(tmpdir(), 'shan-minimum-'));
process.env.TURSO_DATABASE_URL = pathToFileURL(join(directory, 'test.db')).href;
delete process.env.TURSO_AUTH_TOKEN;
process.env.JWT_SECRET = 'isolated-minimum-test';
const { db, one, withTransaction } = await import('../src/db.js');
const { startTestBotBanker, startHumanBanker } = await import('../src/services/shan-banker.js');
const { openNextHand } = await import('../src/services/shan-hands.js');
const { holdBet } = await import('../src/services/shan-bets.js');
const { turnMinimumBetPercent } = await import('../src/services/shan-bet-policy.js');
const { minimumBet } = await import('../src/services/shan-settlement.js');
const { purchaseGamePoints } = await import('../src/services/game-points.js');
let user, room;
before(async () => {
  for (const path of ['../db/schema.sql', '../db/seed.sql', '../db/migrations/030_shan_rooms.sql', '../db/migrations/031_shan_game_state.sql', '../db/migrations/032_shan_house_wallet.sql', '../db/migrations/033_shan_presence.sql', '../db/migrations/034_game_points.sql', '../db/migrations/035_shan_minimum_points.sql', '../db/migrations/038_shan_room_time.sql', '../db/migrations/039_shan_room_kinds.sql', '../db/migrations/040_shan_banker_topup.sql', '../db/migrations/041_shan_room_banker_mode.sql']) await db.executeMultiple(readFileSync(new URL(path, import.meta.url), 'utf8'));
  await applyLateUserColumns(db);
  user = Number((await one(db, "INSERT INTO users(username,password_hash,role,name,balance) VALUES ('min-player','x','user','player',100000) RETURNING id")).id);
  await withTransaction((tx) => purchaseGamePoints(tx, user, 100, 'minimum_purchase_test_01'));
  room = Number((await one(db, 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', [user])).id);
  await db.execute({ sql: 'INSERT INTO shan_room_members(room_id,user_id) VALUES (?,?)', args: [room, user] });
});
after(() => { db.close(); try { rmSync(directory, { recursive: true, force: true }); } catch {} });

test('50-point bot bankroll permits a 5-point bet and snapshots the percentage', async () => {
  const turn = await withTransaction((tx) => startTestBotBanker(tx, { roomId: room, userId: user }));
  assert.equal(turn.initial_bankroll, 50);
  const hand = await withTransaction((tx) => openNextHand(tx, turn.id));
  await assert.rejects(withTransaction((tx) => holdBet(tx, { handId: hand.id, userId: user, stake: 4, requestId: 'min_bet_rejected_0001' })), /minimum/i);
  await db.execute({ sql: "INSERT INTO settings(key,value) VALUES ('shan_bot_settings',?)", args: [JSON.stringify({ bankroll: 50, mode: 'auto', stand_at: 5, catch_enabled: true, minimum_bet_percent: 20 })] });
  assert.equal(await turnMinimumBetPercent(db, turn.id), 10);
  const bet = await withTransaction((tx) => holdBet(tx, { handId: hand.id, userId: user, stake: 5, requestId: 'min_bet_accepted_0001' }));
  assert.equal(bet.reserved, 15);
  const other = Number((await one(db, 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', [user])).id);
  await db.execute({ sql: 'INSERT INTO shan_room_members(room_id,user_id) VALUES (?,?)', args: [other, user] });
  const human = await withTransaction((tx) => startHumanBanker(tx, { roomId: other, userId: user, bankroll: 50 }));
  assert.equal(await turnMinimumBetPercent(db, human.id), 20);
  assert.equal(minimumBet(50, await turnMinimumBetPercent(db, human.id)), 10);
  assert.equal(minimumBet(51, 10), 6);
});

test('migration preserves existing turn records and foreign keys', async () => {
  const scratch = createClient({ url: pathToFileURL(join(directory, 'existing.db')).href });
  try {
    for (const path of ['../db/schema.sql', '../db/seed.sql', '../db/migrations/030_shan_rooms.sql', '../db/migrations/031_shan_game_state.sql', '../db/migrations/032_shan_house_wallet.sql', '../db/migrations/033_shan_presence.sql', '../db/migrations/034_game_points.sql']) await scratch.executeMultiple(readFileSync(new URL(path, import.meta.url), 'utf8'));
    await applyLateUserColumns(scratch);
    const person = Number((await one(scratch, "INSERT INTO users(username,password_hash,role,name) VALUES ('old-player','x','user','old') RETURNING id")).id);
    const oldRoom = Number((await one(scratch, 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', [person])).id);
    const turn = Number((await one(scratch, "INSERT INTO shan_banker_turns(room_id,banker_is_bot,initial_bankroll,remaining_bankroll,status) VALUES (?,1,5000,5000,'finished') RETURNING id", [oldRoom])).id);
    const hand = Number((await one(scratch, "INSERT INTO shan_hands(turn_id,hand_number,status,private_state) VALUES (?,1,'settled','{}') RETURNING id", [turn])).id);
    await scratch.executeMultiple(readFileSync(new URL('../db/migrations/035_shan_minimum_points.sql', import.meta.url), 'utf8'));
    assert.equal(Number((await one(scratch, 'SELECT turn_id FROM shan_hands WHERE id = ?', [hand])).turn_id), turn);
    assert.equal((await scratch.execute('PRAGMA foreign_key_check')).rows.length, 0);
    await assert.rejects(scratch.execute({ sql: 'DELETE FROM shan_banker_turns WHERE id = ?', args: [turn] }), /foreign key/i);
  } finally { scratch.close(); }
});
