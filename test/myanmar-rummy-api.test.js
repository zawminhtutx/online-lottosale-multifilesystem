import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { applyLateUserColumns } from './helpers/late-user-columns.js';

const dir = mkdtempSync(join(tmpdir(), 'rummy-api-'));
process.env.TURSO_DATABASE_URL = pathToFileURL(join(dir, 'test.db')).href;
delete process.env.TURSO_AUTH_TOKEN;
process.env.JWT_SECRET = 'isolated-rummy-api-secret';
const { db } = await import('../src/db.js');
const { app } = await import('../src/app.js');
const { signToken } = await import('../src/auth.js');

test('rummy API uses authenticated participants, server policy and private views', async () => {
  let server;
  try {
    for (const file of ['db/schema.sql', 'db/seed.sql', 'db/migrations/030_shan_rooms.sql',
      'db/migrations/031_shan_game_state.sql', 'db/migrations/032_shan_house_wallet.sql',
      'db/migrations/034_game_points.sql', 'db/migrations/045_myanmar_rummy.sql']) {
      await db.executeMultiple(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'));
    }
    await applyLateUserColumns(db);
    await db.execute('ALTER TABLE users ADD COLUMN dealer INTEGER NOT NULL DEFAULT 0');
    const users = [];
    for (let i = 0; i < 5; i++) {
      const role = i === 0 ? 'admin' : 'user';
      const row = (await db.execute({ sql: 'INSERT INTO users(username,password_hash,role,name) VALUES (?,\'x\',?,?) RETURNING id,role', args: [`p${i}`, role, `P${i}`] })).rows[0];
      users.push({ id: Number(row.id), token: signToken(row) });
      if (i) await db.execute({ sql: 'INSERT INTO game_point_wallets(user_id,balance) VALUES (?,100)', args: [row.id] });
    }
    await db.execute("INSERT OR REPLACE INTO settings(key,value) VALUES ('game_points_enabled','1')");
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
    const base = `http://127.0.0.1:${server.address().port}/api/myanmar-rummy`;
    const api = async (user, path, method = 'GET', body) => {
      const response = await fetch(base + path, { method, headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: response.status, body: await response.json() };
    };
    assert.equal((await api(users[1], '/rooms')).status, 404);
    assert.equal((await api(users[1], '/settings')).status, 403);
    const settings = (await api(users[0], '/settings')).body;
    settings.enabled = true; settings.policy.maxGameFee = 100; settings.policy.maxLoneRate = 10;
    assert.equal((await api(users[0], '/settings', 'PUT', settings)).status, 200);
    assert.equal((await api(users[1], '/features')).body.indicator_cards, true);
    await db.execute("INSERT OR REPLACE INTO settings(key,value) VALUES ('rummy_room_hour_price','2')");
    const roomSettings = { gameFee: 10, loneRate: 1, loneCards: { faces: [{ rank: '7', suit: 'diamonds' }], includeJokers: true },
      turnSeconds: 30, requirePure: true, allowAllJokers: false, maxJokersPerMeld: 2, allowDiscardDrawn: true,
      wrongShowContinues: false };
    const created = await api(users[1], '/rooms', 'POST', { name: 'test', seats: 3, settings: roomSettings, rent_hours: 2, rent_price: 2 });
    assert.equal(created.status, 201);
    const roomId = created.body.id;
    assert.equal(Number((await db.execute({ sql: 'SELECT balance FROM game_point_wallets WHERE user_id=?', args: [users[1].id] })).rows[0].balance), 96);
    assert.equal((await api(users[1], '/rooms-admin')).status, 403);
    assert.equal((await api(users[0], '/rooms-admin')).body[0].id, roomId);
    const adminRoom = await api(users[0], '/rooms-admin', 'POST', { name: 'house', seats: 3, settings: roomSettings });
    assert.equal(adminRoom.status, 201);
    assert.equal((await api(users[0], `/rooms-admin/${adminRoom.body.id}/close`, 'POST', {})).status, 200);
    const archiveUrl = `http://127.0.0.1:${server.address().port}/api/admin-game-rooms/rummy`;
    const archiveHeaders = { Authorization: `Bearer ${users[0].token}` };
    assert.ok((await (await fetch(`${archiveUrl}/closed`, { headers: archiveHeaders })).json()).some(row => row.id === adminRoom.body.id));
    assert.equal((await fetch(`${archiveUrl}/${adminRoom.body.id}`, { method: 'DELETE', headers: archiveHeaders })).status, 200);
    assert.equal((await (await fetch(`${archiveUrl}/closed`, { headers: archiveHeaders })).json()).some(row => row.id === adminRoom.body.id), false);
    assert.equal((await db.execute({ sql: 'SELECT status FROM myanmar_rummy_rooms WHERE id=?', args: [adminRoom.body.id] })).rows[0].status, 'closed');
    assert.equal((await api(users[4], `/rooms/${roomId}/table`)).status, 403);
    for (const user of users.slice(2, 4)) assert.equal((await api(user, `/rooms/${roomId}/join`, 'POST', {})).status, 200);
    assert.equal((await api(users[1], `/rooms/${roomId}/start`, 'POST', {})).status, 400); // wallet gate stays closed
    await db.execute("INSERT INTO settings(key,value) VALUES ('myanmar_rummy_money_ready','1')");
    const started = await api(users[1], `/rooms/${roomId}/start`, 'POST', {});
    assert.equal(started.status, 201);
    assert.equal(started.body.stockCount, 67);
    assert.equal(started.body.discardTop.id, started.body.indicators.upper.id);
    assert.notEqual(started.body.indicators.upper.id, started.body.indicators.lower.id);
    assert.ok(!started.body.myHand.some((card) => card.id === started.body.indicators.lower.id));
    assert.equal((await api(users[0], `/rooms-admin/${roomId}/close`, 'POST', {})).status, 400);
    const table = await api(users[2], `/rooms/${roomId}/table`);
    assert.equal(table.body.game.myHand.length, 13);
    assert.equal('hands' in table.body.game, false);
    assert.equal('stock' in table.body.game, false);
    const roundId = started.body.id;
    assert.equal((await api(users[4], `/rounds/${roundId}/actions`, 'POST', { revision: 0, action: { type: 'draw', source: 'stock' } })).status, 403);
    const draw = await api(users[1], `/rounds/${roundId}/actions`, 'POST', { revision: 0, action: { type: 'draw', source: 'stock' } });
    assert.equal(draw.status, 200);
    assert.equal(draw.body.view.myHand.length, 14);
    assert.ok(draw.body.view.myHand.some(card => card.id === draw.body.drawnCard.id));
    const opponentView = (await api(users[2], `/rooms/${roomId}/table`)).body.game;
    assert.equal('drawnCard' in opponentView, false);
    assert.ok(!opponentView.myHand.some(card => card.id === draw.body.drawnCard.id));
    assert.equal((await api(users[1], `/rounds/${roundId}/actions`, 'POST', { revision: 0, action: { type: 'draw', source: 'stock' } })).status, 400);
    const heldBalance = Number((await db.execute({ sql: 'SELECT balance FROM game_point_wallets WHERE user_id=?', args: [users[1].id] })).rows[0].balance);
    const malformed = await api(users[1], `/rounds/${roundId}/actions`, 'POST', { revision: 1,
      action: { type: 'declare', discardId: draw.body.view.myHand[0].id, groups: [] } });
    assert.equal(malformed.status, 400);
    assert.equal((await api(users[1], `/rooms/${roomId}/table`)).body.game.revision, 1);
    assert.equal(Number((await db.execute({ sql: 'SELECT balance FROM game_point_wallets WHERE user_id=?', args: [users[1].id] })).rows[0].balance), heldBalance);
    await db.execute({ sql: 'UPDATE myanmar_rummy_presence SET last_seen_ms=? WHERE round_id=? AND user_id=?',
      args: [Date.now() - 180001, roundId, users[2].id] });
    const blocked = await api(users[1], `/rounds/${roundId}/actions`, 'POST', { revision: 1,
      action: { type: 'discard', cardId: draw.body.view.myHand[0].id } });
    assert.equal(blocked.status, 400);
    assert.equal((await api(users[2], `/rooms/${roomId}/presence`, 'POST', {})).status, 403);
    await db.execute({ sql: 'UPDATE myanmar_rummy_presence SET last_seen_ms=? WHERE round_id=? AND user_id=?', args: [Date.now(), roundId, users[2].id] });
    const oldSeen = Date.now() - 10000;
    await db.execute({ sql: 'UPDATE myanmar_rummy_presence SET last_seen_ms=? WHERE round_id=? AND user_id=?', args: [oldSeen, roundId, users[1].id] });
    const leaving = await api(users[1], `/rooms/${roomId}/leave`, 'POST', {});
    assert.equal(leaving.body.grace, true);
    assert.ok(Number((await db.execute({ sql: 'SELECT last_seen_ms FROM myanmar_rummy_presence WHERE round_id=? AND user_id=?', args: [roundId, users[1].id] })).rows[0].last_seen_ms) > oldSeen);
    assert.equal((await api(users[1], `/rooms/${roomId}/table`)).status, 200);
    const ids = draw.body.view.myHand.map((card) => card.id);
    const wrongShow = await api(users[1], `/rounds/${roundId}/actions`, 'POST', { revision: 1,
      action: { type: 'declare', discardId: ids[0], groups: [ids.slice(1)] } });
    assert.equal(wrongShow.status, 200);
    assert.equal(wrongShow.body.settlement.kind, 'wrong_show');
    assert.equal(wrongShow.body.restartPending, false);
    const restartedTable = await api(users[2], `/rooms/${roomId}/table`);
    assert.equal(restartedTable.status, 200);
    assert.notEqual(restartedTable.body.game.id, roundId);
    assert.equal(restartedTable.body.game.myHand.length, 13);
    assert.equal(restartedTable.body.lastResult.kind, 'wrong_show');
    assert.deepEqual(restartedTable.body.lastResult.players.map(player => player.username).sort(), ['p1', 'p2', 'p3']);
    assert.equal(Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id=1')).rows[0].balance), 3);
    assert.equal(Number((await db.execute('SELECT SUM(balance) AS total FROM game_point_wallets')).rows[0].total), 252);
    assert.equal((await api(users[1], `/rounds/${roundId}/actions`, 'POST', { revision: 1,
      action: { type: 'declare', discardId: ids[0], groups: [ids.slice(1)] } })).status, 400);
    assert.equal(Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id=1')).rows[0].balance), 3);
    const nextId = restartedTable.body.game.id;
    const firstView = (await api(users[1], `/rooms/${roomId}/table`)).body.game;
    const arranged = await api(users[1], `/rounds/${nextId}/auto-arrange`, 'POST', {});
    assert.equal(arranged.status, 200);
    assert.equal((await api(users[4], `/rounds/${nextId}/auto-arrange`, 'POST', {})).status, 403);
    assert.equal(arranged.body.revision, firstView.revision);
    assert.deepEqual([...arranged.body.groups.flatMap(group => group.ids), ...arranged.body.unmatched].sort(), firstView.myHand.map(card => card.id).sort());
    const openCardId = firstView.discardTop.id;
    const openDraw = await api(users[1], `/rounds/${nextId}/actions`, 'POST', { revision: 0,
      action: { type: 'draw', source: 'discard' } });
    assert.equal(openDraw.status, 200);
    assert.ok(openDraw.body.view.myHand.some((card) => card.id === openCardId));
    assert.equal(openDraw.body.view.indicators.upper.id, openCardId);
    const nextTurn = await api(users[1], `/rounds/${nextId}/actions`, 'POST', { revision: 1,
      action: { type: 'discard', cardId: openDraw.body.view.myHand[0].id } });
    assert.equal(nextTurn.status, 200);
    const forbiddenDraw = await api(users[3], `/rounds/${nextId}/actions`, 'POST', { revision: 2,
      action: { type: 'draw', source: 'discard' } });
    assert.equal(forbiddenDraw.status, 400);
    const nextView = (await api(users[2], `/rooms/${roomId}/table`)).body.game;
    assert.equal(nextView.revision, 2);
    assert.equal(nextView.myHand.length, 13);
    const allowedDraw = await api(users[2], `/rounds/${nextId}/actions`, 'POST', { revision: 2,
      action: { type: 'draw', source: 'discard' } });
    assert.equal(allowedDraw.status, 200);
    assert.equal(allowedDraw.body.view.myHand.length, 14);
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    db.close();
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows handles */ }
  }
});
