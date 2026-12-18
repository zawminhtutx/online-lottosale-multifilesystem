import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// The live database on 2026-12-18: the Shan turns, hands and bets had been cleared, so their ids
// started again at 1, while the settings keyed by the old turn ids were still there. Every attempt
// to seat the house bot collided with them and rolled back, and the join route only logged it: the
// player sat at a table that never dealt.
const directory = mkdtempSync(join(tmpdir(), 'shan-reused-ids-'));
process.env.TURSO_DATABASE_URL = pathToFileURL(join(directory, 'reused.db')).href;
delete process.env.TURSO_AUTH_TOKEN;
delete process.env.SHAN_LOCAL_GAME;
delete process.env.SHAN_ONLINE_GAME;
process.env.JWT_SECRET = 'isolated-reused-ids-secret';
const { db, withTransaction } = await import('../src/db.js');
const { app } = await import('../src/app.js');
const { signToken } = await import('../src/auth.js');
const { moveShanHouseFunds } = await import('../src/services/shan-house-wallet.js');

const OLD_TURNS = 67;
let server, base, player, playerId, adminId, roomId;
const scalar = async (sql, args = []) => Number(Object.values((await db.execute({ sql, args })).rows[0])[0]);

before(async () => {
  for (const path of ['../db/schema.sql', '../db/seed.sql']) await db.executeMultiple(readFileSync(new URL(path, import.meta.url), 'utf8'));
  const from = await scalar("SELECT value FROM settings WHERE key = 'schema_version'");
  for (const file of readdirSync(new URL('../db/migrations/', import.meta.url)).filter((f) => /^\d{3}_.+\.sql$/.test(f)).sort()) {
    if (Number(file.slice(0, 3)) > from) await db.executeMultiple(readFileSync(new URL(`../db/migrations/${file}`, import.meta.url), 'utf8'));
  }
  const user = async (username, role) => (await db.execute({ sql: "INSERT INTO users(username, password_hash, role, name) VALUES (?, 'unused', ?, ?) RETURNING id, role", args: [username, role, username] })).rows[0];
  const admin = await user('reused-admin', 'admin');
  const bettor = await user('reused-player', 'user');
  [adminId, playerId] = [Number(admin.id), Number(bettor.id)];
  player = signToken(bettor);
  await db.execute({ sql: 'INSERT INTO game_point_wallets(user_id, balance) VALUES (?, 5000)', args: [playerId] });
  for (const key of ['shan_online_game_enabled', 'shan_house_ledger_enabled', 'game_points_enabled']) {
    await db.execute({ sql: "INSERT INTO settings(key, value) VALUES (?, '1') ON CONFLICT(key) DO UPDATE SET value = '1'", args: [key] });
  }
  await withTransaction((tx) => moveShanHouseFunds(tx, { requestId: 'reused_ids_funding_0001', type: 'deposit', amount: 100000, actorId: adminId }));
  for (let id = 1; id <= OLD_TURNS; id++) {
    await db.execute({ sql: "INSERT INTO settings(key, value) VALUES (?, '1')", args: [`shan_funded_bot_${id}`] });
  }
  roomId = await scalar("INSERT INTO shan_rooms(owner_id, kind, room_type, banker_bankroll, banker_mode) VALUES (?, 'public', 'normal', 500, 'bot_only') RETURNING id", [adminId]);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
  try { rmSync(directory, { recursive: true, force: true }); } catch {}
});
async function request(method, path, body) {
  const r = await fetch(base + path, { method, headers: { authorization: `Bearer ${player}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, body: await r.json() };
}

test('a public table deals although the turns were cleared and their old settings were left behind', async () => {
  const joined = await request('POST', `/api/shan/lobby/${roomId}/join`, {});
  assert.equal(joined.status, 200, JSON.stringify(joined.body));
  const game = (await request('GET', `/api/shan/rooms/${roomId}/game`)).body;
  assert.equal(game.turn?.banker_is_bot, true, JSON.stringify(game));
  assert.equal(game.hand?.status, 'betting');
  // The bankroll really left the house: an old request id must not be mistaken for this hold.
  assert.equal(await scalar('SELECT balance FROM shan_house_wallet WHERE id = 1'), 99500);
  const bet = await request('POST', `/api/shan/hands/${game.hand.id}/bets`, { stake: 50, request_id: 'reused_ids_bet_request_01' });
  assert.equal(bet.status, 200, JSON.stringify(bet.body));
});

// Seating one bot is not enough: every id up to the highest one left behind is a collision in waiting.
test('the same table plays its hand out, and the next bot turn opens over old settings too', async () => {
  const { reconcileLocalBotClock } = await import('../src/services/shan-local-clock.js');
  // As startOnlineBotClock calls it: no room key, so every open room is looked after.
  let now = Date.now();
  const tick = () => reconcileLocalBotClock(now += 60_000, 0, null);
  const firstHand = await scalar('SELECT MIN(id) FROM shan_hands');
  const status = async () => (await db.execute({ sql: 'SELECT status FROM shan_hands WHERE id = ?', args: [firstHand] })).rows[0].status;
  for (let i = 0; i < 20 && await status() !== 'settled'; i++) await tick();
  assert.equal(await status(), 'settled');
  assert.equal(await scalar("SELECT COUNT(*) FROM shan_bets WHERE status = 'settled'"), 1);

  // Nobody stakes on the next hand, so the lone player is shown out and the bot's turn closes.
  for (let i = 0; i < 20 && await scalar("SELECT COUNT(*) FROM shan_banker_turns WHERE status = 'active'"); i++) await tick();
  assert.equal(await scalar("SELECT COUNT(*) FROM shan_banker_turns WHERE status = 'active'"), 0);
  // No points made or lost on the way: the house and the player still hold what they started with.
  assert.equal(await scalar('SELECT (SELECT balance FROM shan_house_wallet WHERE id = 1) + (SELECT balance FROM game_point_wallets WHERE user_id = ?)', [playerId]), 105000);

  assert.equal((await request('POST', `/api/shan/lobby/${roomId}/join`, {})).status, 200);
  const game = (await request('GET', `/api/shan/rooms/${roomId}/game`)).body;
  assert.equal(game.turn?.banker_is_bot, true, JSON.stringify(game));
  assert.equal(await scalar('SELECT COUNT(*) FROM shan_banker_turns'), 2);
});
