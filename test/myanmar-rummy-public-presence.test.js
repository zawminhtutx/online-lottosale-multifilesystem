import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'rummy-presence-'));
process.env.TURSO_DATABASE_URL = pathToFileURL(join(dir, 'test.db')).href;
delete process.env.TURSO_AUTH_TOKEN;
process.env.JWT_SECRET = 'isolated-rummy-presence';

const { db, withTransaction } = await import('../src/db.js');
const { createRummyRoom, joinRummyRoom, leaveRummyRoom, pruneOfflineRummyPublicMembers } = await import('../src/games/myanmar-rummy/rooms.js');
const { rummyBotIds } = await import('../src/games/myanmar-rummy/bot-accounts.js');
const { renewRummyRoomPresence } = await import('../src/games/myanmar-rummy/presence.js');

test('public ပိုကာ seats prune offline waiting humans after room TTL', async () => {
  try {
    for (const file of ['db/schema.sql', 'db/seed.sql', 'db/migrations/030_shan_rooms.sql',
      'db/migrations/031_shan_game_state.sql', 'db/migrations/032_shan_house_wallet.sql',
      'db/migrations/034_game_points.sql', 'db/migrations/045_myanmar_rummy.sql',
      'db/migrations/048_rummy_public_four_seats.sql', 'db/migrations/051_rummy_six_seats.sql',
      'db/migrations/052_public_room_presence.sql']) {
      await db.executeMultiple(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'));
    }
    const admin = (await db.execute("INSERT INTO users(username,password_hash,role,name) VALUES ('rm-admin','x','admin','A') RETURNING id")).rows[0];
    const human = (await db.execute("INSERT INTO users(username,password_hash,role,name) VALUES ('rm-human','x','user','H') RETURNING id")).rows[0];
    const ghost = (await db.execute("INSERT INTO users(username,password_hash,role,name) VALUES ('rm-ghost','x','user','G') RETURNING id")).rows[0];
    const adminId = Number(admin.id);
    const humanId = Number(human.id);
    const ghostId = Number(ghost.id);
    const policy = {
      maxGameFee: 100, maxLoneRate: 10,
      loneCards: { allowedFaces: [{ rank: '7', suit: 'diamonds' }], allowJokers: true },
    };
    const settings = {
      gameFee: 10, loneRate: 1, loneCards: { faces: [{ rank: '7', suit: 'diamonds' }], includeJokers: true },
      requirePure: true, allowAllJokers: false, maxJokersPerMeld: 1, allowDiscardDrawn: true,
      wrongShowContinues: true,
    };
    const room = await withTransaction((tx) => createRummyRoom(tx, {
      actor: { id: adminId, role: 'admin' },
      room: { name: 'public-rm', kind: 'public', seats: 4, settings },
      adminPolicy: policy,
    }));
    const roomId = Number(room.id);
    await withTransaction((tx) => joinRummyRoom(tx, { roomId, userId: humanId }));
    await withTransaction((tx) => joinRummyRoom(tx, { roomId, userId: ghostId }));

    const bots = await rummyBotIds(db, roomId);
    assert.ok((await db.execute({
      sql: 'SELECT user_id FROM myanmar_rummy_members WHERE room_id = ?', args: [roomId],
    })).rows.some((row) => Number(row.user_id) === ghostId));

    // Live human keeps a heartbeat inside the prune window; ghost never renews.
    const tick = Date.now() + 20_000;
    await withTransaction((tx) => renewRummyRoomPresence(tx, roomId, humanId, tick));
    await withTransaction((tx) => pruneOfflineRummyPublicMembers(tx, tick));
    const after = (await db.execute({
      sql: 'SELECT user_id FROM myanmar_rummy_members WHERE room_id = ?', args: [roomId],
    })).rows.map((row) => Number(row.user_id));
    assert.equal(after.includes(ghostId), false);
    assert.ok(after.includes(humanId));
    assert.ok(after.every((id) => bots.includes(id) || id === humanId));

    // Mid-hand leave still keeps membership (reconnect grace).
    await db.execute({
      sql: `INSERT INTO myanmar_rummy_rounds(room_id, phase, revision, state_json)
        VALUES (?, 'turn_draw', 0, ?)`,
      args: [roomId, JSON.stringify({
        phase: 'turn_draw', revision: 0, players: [humanId], active: [humanId],
        turnUserId: humanId, hands: { [humanId]: [] }, stock: [], discard: [], muck: [],
        eliminated: [], rules: settings,
      })],
    });
    const left = await withTransaction((tx) => leaveRummyRoom(tx, { roomId, userId: humanId }));
    assert.equal(left.grace, true);
    assert.equal((await db.execute({
      sql: 'SELECT COUNT(*) AS n FROM myanmar_rummy_members WHERE room_id = ? AND user_id = ?',
      args: [roomId, humanId],
    })).rows[0].n, 1);
  } finally {
    db.close();
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows handles */ }
  }
});
