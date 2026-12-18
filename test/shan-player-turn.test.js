import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { applyLateUserColumns } from './helpers/late-user-columns.js';

const dir = mkdtempSync(join(tmpdir(), 'shan-turn-'));
process.env.TURSO_DATABASE_URL = pathToFileURL(join(dir, 'test.db')).href;
delete process.env.TURSO_AUTH_TOKEN;
process.env.JWT_SECRET = 'turn-test-only';
const { db, one, withTransaction } = await import('../src/db.js');
const { startHumanBanker, startTestBotBanker } = await import('../src/services/shan-banker.js');
const { openNextHand } = await import('../src/services/shan-hands.js');
const { holdBet } = await import('../src/services/shan-bets.js');
const { finishHand, playerDraw, playerStand } = await import('../src/services/shan-deal.js');
const { reconcileLocalBotClock } = await import('../src/services/shan-local-clock.js');
const { nextBanker } = await import('../src/services/shan-rotation.js');
const { startOnlinePublicBotIfNeeded } = await import('../src/services/shan-online-public.js');
let banker, first, second, room, hand;

before(async () => {
  for (const path of ['../db/schema.sql', '../db/seed.sql', '../db/migrations/030_shan_rooms.sql', '../db/migrations/031_shan_game_state.sql', '../db/migrations/038_shan_room_time.sql', '../db/migrations/039_shan_room_kinds.sql', '../db/migrations/040_shan_banker_topup.sql', '../db/migrations/041_shan_room_banker_mode.sql']) await db.executeMultiple(readFileSync(new URL(path, import.meta.url), 'utf8'));
  await applyLateUserColumns(db);
  const ids = [];
  for (const name of ['turn-banker', 'turn-first', 'turn-second']) ids.push(Number((await one(db, "INSERT INTO users(username,password_hash,role,name,balance,unlimited) VALUES (?,'x','user',?,10000,1) RETURNING id", [name, name])).id));
  [banker, first, second] = ids;
  room = Number((await one(db, 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', [banker])).id);
  for (const id of ids) await db.execute({ sql: 'INSERT INTO shan_room_members(room_id,user_id) VALUES (?,?)', args: [room, id] });
  const turn = await withTransaction((tx) => startHumanBanker(tx, { roomId: room, userId: banker, bankroll: 5000 }));
  hand = (await withTransaction((tx) => openNextHand(tx, turn.id))).id;
  for (const [id, requestId] of [[first, 'turn_first_test_0001'], [second, 'turn_second_test_0001']]) await withTransaction((tx) => holdBet(tx, { handId: hand, userId: id, stake: 500, requestId }));
});
after(() => { db.close(); try { rmSync(dir, { recursive: true, force: true }); } catch {} });

test('unlimited lottery user must have enough points to bet or fund banker', async () => {
  const user = Number((await one(db, "INSERT INTO users(username,password_hash,role,name,balance,unlimited) VALUES ('no-points','x','user','no points',0,1) RETURNING id")).id);
  await db.execute({ sql: 'INSERT INTO shan_room_members(room_id,user_id) VALUES (?,?)', args: [room, user] });
  await assert.rejects(withTransaction((tx) => holdBet(tx, { handId: hand, userId: user, stake: 500, requestId: 'no_points_test_bet_01' })), /balance/i);
  const ownRoom = Number((await one(db, 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', [user])).id);
  await db.execute({ sql: 'INSERT INTO shan_room_members(room_id,user_id) VALUES (?,?)', args: [ownRoom, user] });
  await assert.rejects(withTransaction((tx) => startHumanBanker(tx, { roomId: ownRoom, userId: user, bankroll: 5000 })), /balance/i);
  await db.execute({ sql: "UPDATE shan_rooms SET status = 'closed' WHERE id = ?", args: [ownRoom] });
});

test('expired player with mandatory draw advances to the next player', async () => {
  const now = Date.now();
  const state = { deck: [{ rank: '2', suit: 'clubs' }], banker: [{ rank: '4', suit: 'spades' }, { rank: '3', suit: 'hearts' }], players: [
    { userId: first, cards: [{ rank: 'A', suit: 'clubs' }, { rank: '2', suit: 'diamonds' }], stood: false },
    { userId: second, cards: [{ rank: '4', suit: 'clubs' }, { rank: '3', suit: 'diamonds' }], stood: false },
  ], actionTurnUserId: first, actionDeadlineMs: now - 1 };
  await db.execute({ sql: "UPDATE shan_hands SET status = 'playing', private_state = ? WHERE id = ?", args: [JSON.stringify(state), hand] });
  await assert.rejects(withTransaction((tx) => playerStand(tx, { handId: hand, userId: second })), /turn/i);
  await reconcileLocalBotClock(now, now, null);
  const updated = JSON.parse((await one(db, 'SELECT private_state FROM shan_hands WHERE id = ?', [hand])).private_state);
  assert.equal(updated.players[0].cards.length, 3);
  assert.equal(updated.actionTurnUserId, second);
  assert.ok(updated.actionDeadlineMs > now);
  await reconcileLocalBotClock(updated.actionDeadlineMs, now, null);
  const final = JSON.parse((await one(db, 'SELECT private_state FROM shan_hands WHERE id = ?', [hand])).private_state);
  assert.equal(final.players[1].stood, true);
  assert.equal(final.players[1].cards.length, 2);
  assert.equal(final.actionTurnUserId, null);
});

// Who banks is the room's own setting, chosen when the admin opens a public room (migration 041).
// Bot တစ်ဦးတည်း ဒိုင် means the bot banks every game there, however many players are in — and it says
// nothing about a room a player opened, which has no bot in it at all.
test('a bot-only public room keeps the bot banking with more than two players', async () => {
  // This suite's database predates the house ledger, so the bot's bankroll is the virtual one its
  // own setting names — and migration 031 wants at least 5,000 of it.
  await db.execute({ sql: "INSERT INTO settings(key,value) VALUES ('shan_bot_settings',?)", args: [JSON.stringify({ bankroll: 30000, mode: 'auto', stand_at: 5, catch_enabled: true })] });
  const botOnly = Number((await one(db, "INSERT INTO shan_rooms(owner_id, kind, banker_mode) VALUES (?, 'public', 'bot_only') RETURNING id", [banker])).id);
  for (const id of [banker, first, second]) await db.execute({ sql: 'INSERT INTO shan_room_members(room_id,user_id) VALUES (?,?)', args: [botOnly, id] });
  assert.equal((await nextBanker(db, botOnly)).is_bot, true);
  await assert.rejects(withTransaction((tx) => startHumanBanker(tx, { roomId: botOnly, userId: banker, bankroll: 30000 })), /turn/i);
  const bot = await withTransaction((tx) => startTestBotBanker(tx, { roomId: botOnly, userId: banker }));
  assert.equal(bot.banker_is_bot, 1);

  // The same table run အလှည့်ကျ: the chair is the players' own, and three of them leave the bot out.
  const rotating = Number((await one(db, "INSERT INTO shan_rooms(owner_id, kind, banker_mode) VALUES (?, 'public', 'rotation') RETURNING id", [banker])).id);
  for (const id of [banker, first, second]) await db.execute({ sql: 'INSERT INTO shan_room_members(room_id,user_id) VALUES (?,?)', args: [rotating, id] });
  assert.equal(await nextBanker(db, rotating), null); // nobody has banked it yet: whoever sits down first
  await assert.rejects(withTransaction((tx) => startTestBotBanker(tx, { roomId: rotating, userId: banker })), /three or more/i);

  // A room a player opened takes no bot at all, two players in or not.
  const own = Number((await one(db, 'INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id', [banker])).id);
  for (const id of [banker, first]) await db.execute({ sql: 'INSERT INTO shan_room_members(room_id,user_id) VALUES (?,?)', args: [own, id] });
  assert.equal(await nextBanker(db, own), null);
  assert.equal(await startOnlinePublicBotIfNeeded(db, own, { first: true }), null);

  // Shut the three of them again: an open public room with players in it and no banker is what the
  // clock goes looking for, and this suite's database has no house wallet to fund one from.
  for (const id of [botOnly, rotating, own]) {
    await db.execute({ sql: 'DELETE FROM shan_room_members WHERE room_id = ?', args: [id] });
    await db.execute({ sql: "UPDATE shan_rooms SET status = 'closed' WHERE id = ?", args: [id] });
  }
});

// ဒိုင်က ၈ / ၉ (၁၈ / ၁၉ ပါ) ဆိုရင် မဒိုသော ထိုးသား ဖဲဆွဲစရာ မလိုဘဲ ရှုံးသည်: the banker's ဒို ends the hand
// where it stands, so nobody draws against it and the banker settles it as it is.
test('a banker showing do ends the hand, and nobody draws against it', async () => {
  const now = Date.now();
  // ၄+၅ in the banker's hand is nine. One player holds three points and would otherwise have to
  // draw; the other holds seven and could have chosen to.
  const state = { deck: [{ rank: '7', suit: 'clubs' }],
    banker: [{ rank: '4', suit: 'spades' }, { rank: '5', suit: 'hearts' }],
    players: [
      { userId: first, cards: [{ rank: 'A', suit: 'clubs' }, { rank: '2', suit: 'diamonds' }], stood: false },
      { userId: second, cards: [{ rank: '4', suit: 'clubs' }, { rank: '3', suit: 'diamonds' }], stood: false },
    ], actionTurnUserId: first, actionDeadlineMs: now - 1 };
  await db.execute({ sql: "UPDATE shan_hands SET status = 'playing', private_state = ? WHERE id = ?", args: [JSON.stringify(state), hand] });

  // Asking for a card is refused, and the clock leaves the seat alone instead of drawing for it.
  await assert.rejects(withTransaction((tx) => playerDraw(tx, { handId: hand, userId: first })), /ဒို/);
  await reconcileLocalBotClock(now, now, null);
  const waiting = JSON.parse((await one(db, 'SELECT private_state FROM shan_hands WHERE id = ?', [hand])).private_state);
  assert.deepEqual(waiting.players.map((player) => player.cards.length), [2, 2]);

  // The banker settles it with both players still unmoved: both lose, neither having drawn.
  const result = await withTransaction((tx) => finishHand(tx, hand));
  assert.deepEqual(result.settlements.map((settlement) => settlement.outcome), ['loss', 'loss']);
  const settled = JSON.parse((await one(db, 'SELECT private_state FROM shan_hands WHERE id = ?', [hand])).private_state);
  assert.deepEqual(settled.players.map((player) => player.cards.length), [2, 2]);
  assert.equal((await one(db, 'SELECT status FROM shan_hands WHERE id = ?', [hand])).status, 'settled');
});
