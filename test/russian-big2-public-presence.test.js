import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

test('public ရာရှင် and ဘစ်ဂျူး seats prune offline waiting humans', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rs-big2-presence-'));
  process.env.TURSO_DATABASE_URL = pathToFileURL(join(dir, 'test.db')).href;
  delete process.env.TURSO_AUTH_TOKEN;
  process.env.JWT_SECRET = 'isolated-rs-big2-presence';

  const { db, withTransaction } = await import('../src/db.js');
  const { createRussianRoom, joinRussianRoom, pruneOfflineRussianPublicMembers } = await import('../src/services/russian-rooms.js');
  const { renewRussianPresence } = await import('../src/services/russian-presence.js');
  const { russianBotIds } = await import('../src/services/russian-bot.js');
  const { createBig2Room, joinBig2Room, pruneOfflineBig2PublicMembers } = await import('../src/services/big2-rooms.js');
  const { renewBig2Presence } = await import('../src/services/big2-presence.js');
  const { big2BotIds } = await import('../src/services/big2-bot.js');

  try {
    for (const file of ['db/schema.sql', 'db/seed.sql', 'db/migrations/030_shan_rooms.sql',
      'db/migrations/031_shan_game_state.sql', 'db/migrations/032_shan_house_wallet.sql',
      'db/migrations/034_game_points.sql', 'db/migrations/042_big2.sql', 'db/migrations/043_russian.sql',
      'db/migrations/044_russian_stakes.sql', 'db/migrations/046_russian_all_pairs.sql',
      'db/migrations/052_public_room_presence.sql']) {
      await db.executeMultiple(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'));
    }
    await db.execute("INSERT OR REPLACE INTO settings(key,value) VALUES ('russian_settings', ?)", [
      JSON.stringify({
        enabled: true, seats: 4, arrange_seconds: 60, showdown_seconds: 8,
        top_rate: 1, middle_rate: 1, bottom_rate: 1, top_trips_times: 1, quads_times: 1, straight_flush_times: 1,
        fee_percent: 0,
      }),
    ]);
    await db.execute("INSERT OR REPLACE INTO settings(key,value) VALUES ('big2_settings', ?)", [
      JSON.stringify({
        enabled: true, per_card: 10, per_card_max: 100, base_stake: 0, base_stake_max: 1000,
        settle_all: true, fee_percent: 0, turn_seconds: 30,
      }),
    ]);

    const admin = (await db.execute("INSERT INTO users(username,password_hash,role,name) VALUES ('pg-admin','x','admin','A') RETURNING id")).rows[0];
    const human = (await db.execute("INSERT INTO users(username,password_hash,role,name) VALUES ('pg-human','x','user','H') RETURNING id")).rows[0];
    const ghost = (await db.execute("INSERT INTO users(username,password_hash,role,name) VALUES ('pg-ghost','x','user','G') RETURNING id")).rows[0];
    const adminId = Number(admin.id);
    const humanId = Number(human.id);
    const ghostId = Number(ghost.id);

    const rs = await withTransaction((tx) => createRussianRoom(tx, {
      userId: adminId, name: 'public-rs', seats: 4, kind: 'public',
    }));
    await withTransaction((tx) => joinRussianRoom(tx, Number(rs.id), humanId));
    await withTransaction((tx) => joinRussianRoom(tx, Number(rs.id), ghostId));
    const rsBots = await russianBotIds(db);
    const rsTick = Date.now() + 20_000;
    await withTransaction((tx) => renewRussianPresence(tx, Number(rs.id), humanId, rsTick));
    await withTransaction((tx) => pruneOfflineRussianPublicMembers(tx, rsTick));
    const rsAfter = (await db.execute({
      sql: 'SELECT user_id FROM russian_room_members WHERE room_id = ?', args: [Number(rs.id)],
    })).rows.map((row) => Number(row.user_id));
    assert.equal(rsAfter.includes(ghostId), false);
    assert.ok(rsAfter.includes(humanId));
    assert.ok(rsAfter.every((id) => rsBots.includes(id) || id === humanId));

    const b2 = await withTransaction((tx) => createBig2Room(tx, {
      userId: adminId, name: 'public-b2', seats: 4, kind: 'public', perCard: 10, baseStake: 0, settleAll: true,
    }));
    await withTransaction((tx) => joinBig2Room(tx, Number(b2.id), humanId));
    await withTransaction((tx) => joinBig2Room(tx, Number(b2.id), ghostId));
    const b2Bots = await big2BotIds(db);
    const b2Tick = Date.now() + 20_000;
    await withTransaction((tx) => renewBig2Presence(tx, Number(b2.id), humanId, b2Tick));
    await withTransaction((tx) => pruneOfflineBig2PublicMembers(tx, b2Tick));
    const b2After = (await db.execute({
      sql: 'SELECT user_id FROM big2_room_members WHERE room_id = ?', args: [Number(b2.id)],
    })).rows.map((row) => Number(row.user_id));
    assert.equal(b2After.includes(ghostId), false);
    assert.ok(b2After.includes(humanId));
    assert.ok(b2After.every((id) => b2Bots.includes(id) || id === humanId));
  } finally {
    db.close();
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows */ }
  }
});
