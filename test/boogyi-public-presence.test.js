import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'boogyi-presence-'));
process.env.TURSO_DATABASE_URL = pathToFileURL(join(dir, 'test.db')).href;
delete process.env.TURSO_AUTH_TOKEN;
process.env.JWT_SECRET = 'isolated-boogyi-presence';

const { db, withTransaction } = await import('../src/db.js');
const { createBoogyiRoom, joinBoogyiRoom, leaveBoogyiRoom, pruneOfflineBoogyiPublicMembers } = await import('../src/services/boogyi-rooms.js');
const { boogyiBotIds } = await import('../src/services/boogyi-bot.js');
const { renewBoogyiPresence } = await import('../src/services/boogyi-presence.js');

test('public boogyi seats drop on leave and prune offline waiting humans', async () => {
  try {
    for (const file of ['db/schema.sql', 'db/seed.sql', 'db/migrations/030_shan_rooms.sql',
      'db/migrations/031_shan_game_state.sql', 'db/migrations/032_shan_house_wallet.sql',
      'db/migrations/034_game_points.sql', 'db/migrations/049_boogyi.sql',
      'db/migrations/050_boogyi_presence.sql']) {
      await db.executeMultiple(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'));
    }
    await db.execute("INSERT OR REPLACE INTO settings(key,value) VALUES ('boogyi_settings', ?)", [
      JSON.stringify({
        enabled: true, seats: 6, bet_min: 100, bet_max: 10000,
        arrange_seconds: 30, banker_ask_seconds: 10, betting_seconds: 15, showdown_seconds: 8,
      }),
    ]);

    const admin = (await db.execute("INSERT INTO users(username,password_hash,role,name) VALUES ('bg-admin','x','admin','A') RETURNING id")).rows[0];
    const human = (await db.execute("INSERT INTO users(username,password_hash,role,name) VALUES ('bg-human','x','user','H') RETURNING id")).rows[0];
    const ghost = (await db.execute("INSERT INTO users(username,password_hash,role,name) VALUES ('bg-ghost','x','user','G') RETURNING id")).rows[0];
    const adminId = Number(admin.id);
    const humanId = Number(human.id);
    const ghostId = Number(ghost.id);

    const room = await withTransaction((tx) => createBoogyiRoom(tx, {
      userId: adminId, name: 'public-bg', seats: 6, betMin: 100, betMax: 1000, kind: 'public',
    }));
    const roomId = Number(room.id);
    await withTransaction((tx) => joinBoogyiRoom(tx, roomId, humanId));
    await withTransaction((tx) => joinBoogyiRoom(tx, roomId, ghostId));

    const bots = await boogyiBotIds(db);
    const before = (await db.execute({
      sql: 'SELECT user_id FROM boogyi_room_members WHERE room_id = ?', args: [roomId],
    })).rows.map((row) => Number(row.user_id));
    assert.ok(before.includes(humanId));
    assert.ok(before.includes(ghostId));

    // Leave is allowed even when a live game row exists (membership only).
    await db.execute({
      sql: `INSERT INTO boogyi_games(room_id, status, bet_min, bet_max, private_state)
        VALUES (?, 'betting', 100, 1000, '{}')`,
      args: [roomId],
    });
    const gameId = Number((await db.execute('SELECT id FROM boogyi_games ORDER BY id DESC LIMIT 1')).rows[0].id);
    await db.execute({
      sql: 'INSERT INTO boogyi_game_seats(game_id, user_id, seat, reserved) VALUES (?, ?, 1, 0)',
      args: [gameId, humanId],
    });
    await withTransaction((tx) => leaveBoogyiRoom(tx, roomId, humanId));
    assert.equal((await db.execute({
      sql: 'SELECT COUNT(*) AS n FROM boogyi_room_members WHERE room_id = ? AND user_id = ?',
      args: [roomId, humanId],
    })).rows[0].n, 0);
    assert.equal((await db.execute({
      sql: 'SELECT COUNT(*) AS n FROM boogyi_game_seats WHERE game_id = ? AND user_id = ?',
      args: [gameId, humanId],
    })).rows[0].n, 1);

    // Ghost never renewed presence → prune removes them after TTL; bots may refill.
    await withTransaction((tx) => renewBoogyiPresence(tx, roomId, humanId, Date.now()));
    await withTransaction((tx) => pruneOfflineBoogyiPublicMembers(tx, Date.now() + 20_000));
    const after = (await db.execute({
      sql: 'SELECT user_id FROM boogyi_room_members WHERE room_id = ?', args: [roomId],
    })).rows.map((row) => Number(row.user_id));
    assert.equal(after.includes(ghostId), false);
    assert.ok(after.every((id) => bots.includes(id) || id === humanId));
  } finally {
    db.close();
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows handles */ }
  }
});
