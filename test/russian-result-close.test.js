import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { applyLateUserColumns } from './helpers/late-user-columns.js';

const directory = mkdtempSync(join(tmpdir(), 'russian-close-'));
process.env.TURSO_DATABASE_URL = pathToFileURL(join(directory, 'test.db')).href;
delete process.env.TURSO_AUTH_TOKEN;
process.env.JWT_SECRET = 'isolated-russian-close-test-secret';
const { db } = await import('../src/db.js');
const { app } = await import('../src/app.js');
const { signToken } = await import('../src/auth.js');

test('close settles the game without starting another and preserves the room', async () => {
  let server;
  try {
    for (const file of ['db/schema.sql', 'db/seed.sql', 'db/migrations/030_shan_rooms.sql',
      'db/migrations/031_shan_game_state.sql', 'db/migrations/032_shan_house_wallet.sql',
      'db/migrations/033_shan_presence.sql', 'db/migrations/034_game_points.sql',
      'db/migrations/035_shan_minimum_points.sql', 'db/migrations/042_big2.sql',
      'db/migrations/043_russian.sql', 'db/migrations/044_russian_stakes.sql']) {
      await db.executeMultiple(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'));
    }
    await applyLateUserColumns(db);
    await db.execute('ALTER TABLE users ADD COLUMN dealer INTEGER NOT NULL DEFAULT 0');
    await db.execute({ sql: 'INSERT INTO settings(key,value) VALUES (?,?)', args: ['russian_settings', JSON.stringify({ enabled: true })] });
    const user = (await db.execute("INSERT INTO users(username,password_hash,role,name) VALUES ('close-test','!', 'user','Player') RETURNING id,role")).rows[0];
    const second = (await db.execute("INSERT INTO users(username,password_hash,role,name) VALUES ('close-test-2','!', 'user','Player 2') RETURNING id")).rows[0];
    const userId = Number(user.id);
    const room = (await db.execute({ sql: "INSERT INTO russian_rooms(owner_id,kind,name) VALUES (?, 'private','test') RETURNING id", args: [userId] })).rows[0];
    await db.execute({ sql: 'INSERT INTO russian_room_members(room_id,user_id) VALUES (?,?)', args: [Number(room.id), userId] });
    await db.execute({ sql: 'INSERT INTO russian_room_members(room_id,user_id) VALUES (?,?)', args: [Number(room.id), Number(second.id)] });
    await db.execute({ sql: 'UPDATE russian_rooms SET top_rate=0,middle_rate=0,bottom_rate=0 WHERE id=?', args: [Number(room.id)] });
    const game = (await db.execute({ sql: "INSERT INTO russian_games(room_id,status,mode,rules_json,private_state,arrange_deadline_ms,showdown_until_ms) VALUES (?, 'showdown','all_pairs','{}','{}',1,?) RETURNING id", args: [Number(room.id), Date.now() + 60000] })).rows[0];
    await db.execute({ sql: 'INSERT INTO russian_game_seats(game_id,user_id,seat) VALUES (?,?,0)', args: [Number(game.id), userId] });
    server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const url = `http://127.0.0.1:${server.address().port}/api/russian/games/${game.id}/result/close`;
    const post = (body = { start_next: false }) => fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${signToken(user)}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await post()).status, 400);
    await db.execute({ sql: 'UPDATE russian_games SET showdown_until_ms=1 WHERE id=?', args: [Number(game.id)] });
    const response = await post();
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { closed: true, started: false });
    assert.equal((await db.execute({ sql: "SELECT COUNT(*) AS n FROM russian_games WHERE room_id=? AND status IN ('arranging','showdown')", args: [Number(room.id)] })).rows[0].n, 0);
    assert.equal((await db.execute({ sql: 'SELECT status FROM russian_rooms WHERE id=?', args: [Number(room.id)] })).rows[0].status, 'open');
    await db.execute({ sql: "UPDATE russian_games SET status='showdown', settled_at=NULL WHERE id=?", args: [Number(game.id)] });
    const legacyClose = await post({});
    assert.equal(legacyClose.status, 200);
    assert.deepEqual(await legacyClose.json(), { closed: true, started: false });
    assert.equal((await db.execute({ sql: "SELECT COUNT(*) AS n FROM russian_games WHERE room_id=? AND status IN ('arranging','showdown')", args: [Number(room.id)] })).rows[0].n, 0);
    await db.execute({ sql: "UPDATE russian_games SET status='showdown', settled_at=NULL WHERE id=?", args: [Number(game.id)] });
    const restart = await post({ start_next: true });
    assert.equal(restart.status, 200);
    const next = await restart.json();
    assert.equal(next.closed, true);
    assert.equal(next.started, true, next.message);
    assert.notEqual(Number(next.game_id), Number(game.id));
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    db.close();
  }
});
