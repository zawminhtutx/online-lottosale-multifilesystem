import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { applyLateUserColumns } from './helpers/late-user-columns.js';

const directory = mkdtempSync(join(tmpdir(), 'shan-player-recovery-'));
process.env.TURSO_DATABASE_URL = pathToFileURL(join(directory, 'local.db')).href;
delete process.env.TURSO_AUTH_TOKEN;
process.env.JWT_SECRET = 'local-recovery-test-secret';
const { db, withTransaction } = await import('../src/db.js');
const { startHumanBanker, startTestBotBanker } = await import('../src/services/shan-banker.js');
const { openNextHand } = await import('../src/services/shan-hands.js');
const { holdBet } = await import('../src/services/shan-bets.js');
const { reconcileLocalPlayerDisconnects, resetLocalRecoveryGrace } = await import('../src/services/shan-local-recovery.js');
let nextId = 0;
before(async () => {
  for (const path of ['../db/schema.sql', '../db/seed.sql', '../db/migrations/030_shan_rooms.sql', '../db/migrations/031_shan_game_state.sql', '../db/migrations/038_shan_room_time.sql', '../db/migrations/039_shan_room_kinds.sql', '../db/migrations/040_shan_banker_topup.sql', '../db/migrations/041_shan_room_banker_mode.sql']) {
    await db.executeMultiple(readFileSync(new URL(path, import.meta.url), 'utf8'));
  }
  await applyLateUserColumns(db);
  await db.execute({ sql: "INSERT INTO settings(key,value) VALUES ('shan_bot_settings',?)", args: [JSON.stringify({ bankroll: 30000, mode: 'auto', stand_at: 5, catch_enabled: true })] });
});
after(() => { db.close(); try { rmSync(directory, { recursive: true, force: true }); } catch {} });

async function round(cards) {
  const n = nextId++;
  const people = [];
  for (const role of ['banker', 'player']) {
    const row = (await db.execute({ sql: "INSERT INTO users(username, password_hash, role, name, balance) VALUES (?, 'unused', 'user', ?, 10000) RETURNING id", args: [`recovery-${role}-${n}`, role] })).rows[0];
    people.push(Number(row.id));
  }
  const [banker, player] = people;
  const room = Number((await db.execute({ sql: 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', args: [banker] })).rows[0].id);
  for (const user of people) await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [room, user] });
  const turn = await withTransaction((tx) => startHumanBanker(tx, { roomId: room, userId: banker, bankroll: 5000 }));
  const hand = await withTransaction((tx) => openNextHand(tx, turn.id));
  await withTransaction((tx) => holdBet(tx, { handId: hand.id, userId: player, stake: 500, requestId: `recovery_bet_request_${n}_0001` }));
  const state = { deck: [{ rank: 'K', suit: 'hearts' }], banker: [{ rank: '4', suit: 'spades' }, { rank: '3', suit: 'clubs' }], players: [{ userId: player, cards, stood: false }] };
  await db.execute({ sql: "UPDATE shan_hands SET status = 'playing', private_state = ? WHERE id = ?", args: [JSON.stringify(state), hand.id] });
  return { banker, player, handId: hand.id };
}
async function playerState(handId) {
  return JSON.parse((await db.execute({ sql: 'SELECT private_state FROM shan_hands WHERE id = ?', args: [handId] })).rows[0].private_state).players[0];
}

test('offline player draws only after fifteen seconds when drawing is mandatory', async () => {
  const r = await round([{ rank: 'A', suit: 'clubs' }, { rank: '2', suit: 'diamonds' }]);
  await reconcileLocalPlayerDisconnects([r.banker], 1000);
  await reconcileLocalPlayerDisconnects([r.banker], 15999);
  assert.equal((await playerState(r.handId)).cards.length, 2);
  await reconcileLocalPlayerDisconnects([r.banker], 16000);
  const player = await playerState(r.handId);
  assert.equal(player.cards.length, 3);
  assert.equal(player.stood, true);
  await reconcileLocalPlayerDisconnects([r.banker], 200000);
  assert.equal((await playerState(r.handId)).cards.length, 3);
});

test('offline player stands when allowed, while reconnect and restart reset the grace period', async () => {
  const r = await round([{ rank: '4', suit: 'clubs' }, { rank: '3', suit: 'diamonds' }]);
  await reconcileLocalPlayerDisconnects([r.banker], 1000);
  await reconcileLocalPlayerDisconnects([r.banker, r.player], 15999);
  await reconcileLocalPlayerDisconnects([r.banker], 200000);
  await reconcileLocalPlayerDisconnects([r.banker], 214999);
  assert.equal((await playerState(r.handId)).stood, false);
  await resetLocalRecoveryGrace();
  await reconcileLocalPlayerDisconnects([r.banker], 500000);
  await reconcileLocalPlayerDisconnects([r.banker], 514999);
  assert.equal((await playerState(r.handId)).stood, false);
  await reconcileLocalPlayerDisconnects([r.banker], 515000);
  const player = await playerState(r.handId);
  assert.equal(player.stood, true);
  assert.equal(player.cards.length, 2);
});

test('offline player auto-action lets a bot banker settle the hand', async () => {
  const user = Number((await db.execute("INSERT INTO users(username, password_hash, role, name, balance) VALUES ('recovery-bot-player', 'unused', 'user', 'player', 10000) RETURNING id")).rows[0].id);
  const room = Number((await db.execute({ sql: 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', args: [user] })).rows[0].id);
  await db.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [room, user] });
  const turn = await withTransaction((tx) => startTestBotBanker(tx, { roomId: room, userId: user }));
  const hand = await withTransaction((tx) => openNextHand(tx, turn.id));
  await withTransaction((tx) => holdBet(tx, { handId: hand.id, userId: user, stake: 3000, requestId: 'recovery_bot_bet_request_01' }));
  const state = { deck: [{ rank: 'K', suit: 'hearts' }], banker: [{ rank: '4', suit: 'spades' }, { rank: '3', suit: 'clubs' }], players: [{ userId: user, cards: [{ rank: 'A', suit: 'clubs' }, { rank: '2', suit: 'diamonds' }], stood: false }] };
  await db.execute({ sql: "UPDATE shan_hands SET status = 'playing', private_state = ? WHERE id = ?", args: [JSON.stringify(state), hand.id] });
  await reconcileLocalPlayerDisconnects([], 1000);
  await reconcileLocalPlayerDisconnects([], 16000);
  const final = (await db.execute({ sql: 'SELECT status FROM shan_hands WHERE id = ?', args: [hand.id] })).rows[0];
  assert.equal(final.status, 'settled');
  assert.equal((await playerState(hand.id)).cards.length, 3);
});
