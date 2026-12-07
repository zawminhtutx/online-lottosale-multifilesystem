import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { applyLateUserColumns } from './helpers/late-user-columns.js';

const directory = mkdtempSync(join(tmpdir(), 'shan-seats-'));
process.env.TURSO_DATABASE_URL = pathToFileURL(join(directory, 'test.db')).href;
delete process.env.TURSO_AUTH_TOKEN;
process.env.JWT_SECRET = 'seat-recovery-test';
const { db, one, withTransaction } = await import('../src/db.js');
const { startHumanBanker } = await import('../src/services/shan-banker.js');
const { openNextHand } = await import('../src/services/shan-hands.js');
const { holdBet } = await import('../src/services/shan-bets.js');
const { reconcileDisconnectedSeats } = await import('../src/services/shan-disconnected-seats.js');

before(async () => {
  for (const path of ['../db/schema.sql', '../db/seed.sql', '../db/migrations/030_shan_rooms.sql', '../db/migrations/031_shan_game_state.sql', '../db/migrations/033_shan_presence.sql', '../db/migrations/038_shan_room_time.sql', '../db/migrations/039_shan_room_kinds.sql', '../db/migrations/040_shan_banker_topup.sql', '../db/migrations/041_shan_room_banker_mode.sql'])
    await db.executeMultiple(readFileSync(new URL(path, import.meta.url), 'utf8'));
  await applyLateUserColumns(db);
});
after(() => { db.close(); try { rmSync(directory, { recursive: true, force: true }); } catch {} });

test('expired disconnected bettor is refunded once before dealing; reconnect cancels the timer', async () => {
  const banker = Number((await one(db, "INSERT INTO users(username, password_hash, role, name, balance) VALUES ('seat-banker','x','user','banker',10000) RETURNING id")).id);
  const player = Number((await one(db, "INSERT INTO users(username, password_hash, role, name, balance) VALUES ('seat-player','x','user','player',10000) RETURNING id")).id);
  const room = Number((await one(db, 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', [banker])).id);
  for (const user of [banker, player]) await db.execute({ sql: 'INSERT INTO shan_room_members(room_id,user_id) VALUES (?,?)', args: [room, user] });
  const turn = await withTransaction((tx) => startHumanBanker(tx, { roomId: room, userId: banker, bankroll: 5000 }));
  const hand = await withTransaction((tx) => openNextHand(tx, turn.id));
  await withTransaction((tx) => holdBet(tx, { handId: hand.id, userId: player, stake: 500, requestId: 'seat_refund_request_0001' }));
  const beforeBalance = Number((await one(db, 'SELECT balance FROM users WHERE id = ?', [player])).balance);
  await reconcileDisconnectedSeats(1000);
  await db.execute({ sql: 'INSERT INTO shan_presence_sessions(session_id,user_id,expires_at_ms) VALUES (?,?,?)', args: [`room:${room}:${player}`, player, 20000] });
  await reconcileDisconnectedSeats(16000);
  assert.ok(await one(db, 'SELECT user_id FROM shan_room_members WHERE room_id = ? AND user_id = ?', [room, player]));
  await reconcileDisconnectedSeats(20000);
  await reconcileDisconnectedSeats(35000);
  await reconcileDisconnectedSeats(50000);
  assert.equal(await one(db, 'SELECT user_id FROM shan_room_members WHERE room_id = ? AND user_id = ?', [room, player]), undefined);
  assert.equal((await one(db, 'SELECT status FROM shan_bets WHERE hand_id = ?', [hand.id])).status, 'refunded');
  assert.equal(Number((await one(db, 'SELECT balance FROM users WHERE id = ?', [player])).balance), beforeBalance + 1500);
  assert.ok(await one(db, 'SELECT user_id FROM shan_room_members WHERE room_id = ? AND user_id = ?', [room, banker]));
});

test('a dealt player remains seated through settlement even when their bet is already settled', async () => {
  const banker = Number((await one(db, "SELECT id FROM users WHERE username = 'seat-banker'")).id);
  const room = Number((await one(db, 'SELECT id FROM shan_rooms WHERE owner_id = ?', [banker])).id);
  const hand = Number((await one(db, 'SELECT id FROM shan_hands LIMIT 1')).id);
  const player = Number((await one(db, "INSERT INTO users(username,password_hash,role,name,balance) VALUES ('seat-playing','x','user','player',10000) RETURNING id")).id);
  await db.execute({ sql: 'INSERT INTO shan_room_members(room_id,user_id) VALUES (?,?)', args: [room, player] });
  await withTransaction((tx) => holdBet(tx, { handId: hand, userId: player, stake: 500, requestId: 'seat_playing_request_0001' }));
  await db.execute({ sql: "UPDATE shan_hands SET status = 'playing' WHERE id = ?", args: [hand] });
  await db.execute({ sql: "UPDATE shan_bets SET status = 'settled' WHERE hand_id = ? AND user_id = ?", args: [hand, player] });
  await reconcileDisconnectedSeats(60000);
  await reconcileDisconnectedSeats(75000);
  assert.ok(await one(db, 'SELECT user_id FROM shan_room_members WHERE room_id = ? AND user_id = ?', [room, player]));
  await db.execute({ sql: "UPDATE shan_hands SET status = 'settled' WHERE id = ?", args: [hand] });
  await reconcileDisconnectedSeats(80000);
  assert.equal(await one(db, 'SELECT user_id FROM shan_room_members WHERE room_id = ? AND user_id = ?', [room, player]), undefined);
});
