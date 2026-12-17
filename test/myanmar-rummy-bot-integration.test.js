import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'rummy-bots-'));
process.env.TURSO_DATABASE_URL = pathToFileURL(join(dir, 'test.db')).href;
delete process.env.TURSO_AUTH_TOKEN;
const { db, withTransaction } = await import('../src/db.js');
const { createRummyRoom, joinRummyRoom, leaveRummyRoom } = await import('../src/games/myanmar-rummy/rooms.js');
const { rummyBotIds } = await import('../src/games/myanmar-rummy/bot-accounts.js');
const { startRummyRoundWithHolds } = await import('../src/games/myanmar-rummy/start-round.js');
const { advanceRummyBots } = await import('../src/games/myanmar-rummy/bot-runner.js');
const { readRummyRound } = await import('../src/games/myanmar-rummy/store.js');
const { applyRummyAction } = await import('../src/games/myanmar-rummy/actions.js');
const { rummyDiscardRestriction } = await import('../src/games/myanmar-rummy/discard-rules.js');

test('public seats replace bots, and funded bots play and settle atomically', async () => {
  try {
    for (const p of ['db/schema.sql', 'db/seed.sql', 'db/migrations/030_shan_rooms.sql', 'db/migrations/031_shan_game_state.sql', 'db/migrations/032_shan_house_wallet.sql', 'db/migrations/045_myanmar_rummy.sql', 'db/migrations/052_public_room_presence.sql']) {
      await db.executeMultiple(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));
    }
    await db.execute('CREATE TABLE game_point_wallets (user_id INTEGER PRIMARY KEY, balance INTEGER NOT NULL DEFAULT 0, updated_at TEXT)');
    await db.execute('CREATE TABLE game_point_transactions (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, delta INTEGER NOT NULL, balance_after INTEGER NOT NULL, type TEXT NOT NULL, request_id TEXT, note TEXT, UNIQUE(user_id,request_id))');
    for (const key of ['game_points_enabled', 'myanmar_rummy_money_ready', 'shan_house_ledger_enabled']) {
      await db.execute({ sql: "INSERT INTO settings(key,value) VALUES (?, '1') ON CONFLICT(key) DO UPDATE SET value='1'", args: [key] });
    }
    await db.execute('UPDATE shan_house_wallet SET balance=10000 WHERE id=1');
    const humans = [];
    for (let i = 0; i < 4; i++) {
      const user = (await db.execute({ sql: "INSERT INTO users(username,password_hash,role,name) VALUES (?, '!', 'user', ?) RETURNING id", args: [`rummy-person-${i}`, `Person ${i}`] })).rows[0];
      humans.push(Number(user.id));
      await db.execute({ sql: 'INSERT INTO game_point_wallets(user_id,balance) VALUES (?,1000)', args: [Number(user.id)] });
    }
    const settings = { gameFee: 10, loneRate: 0, loneCards: { faces: [], includeJokers: false }, requirePure: true, allowAllJokers: false, maxJokersPerMeld: 2, allowDiscardDrawn: false };
    const policy = { maxGameFee: 100, maxLoneRate: 10, loneCards: { allowedFaces: [], allowJokers: false } };
    const room = await withTransaction(tx => createRummyRoom(tx, { actor: { id: humans[0], role: 'admin' }, room: { name: 'public', kind: 'public', seats: 3, settings }, adminPolicy: policy }));
    assert.equal(Number(room.seats), 4);
    // A pre-migration room is upgraded when a player joins as well.
    await db.execute({ sql: 'UPDATE myanmar_rummy_rooms SET seats=3 WHERE id=?', args: [room.id] });
    for (let i = 0; i < 4; i++) {
      await withTransaction(tx => joinRummyRoom(tx, { roomId: room.id, userId: humans[i] }));
      const bots = await rummyBotIds(db, room.id);
      const members = (await db.execute({ sql: 'SELECT user_id FROM myanmar_rummy_members WHERE room_id=?', args: [room.id] })).rows;
      assert.equal(Number((await db.execute({ sql: 'SELECT seats FROM myanmar_rummy_rooms WHERE id=?', args: [room.id] })).rows[0].seats), 4);
      assert.equal(members.length, 4);
      assert.equal(members.filter(x => bots.includes(Number(x.user_id))).length, 3 - i);
    }
    for (const userId of humans.slice(1)) await withTransaction(tx => leaveRummyRoom(tx, { roomId: room.id, userId }));
    const before = Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id=1')).rows[0].balance);
    const humanBefore = Number((await db.execute({ sql: 'SELECT balance FROM game_point_wallets WHERE user_id=?', args: [humans[0]] })).rows[0].balance);
    const started = await withTransaction(tx => startRummyRoundWithHolds(tx, { roomId: room.id, userId: humans[0], adminPolicy: policy }));
    assert.ok(Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id=1')).rows[0].balance) < before);
    let round = await readRummyRound(db, started.roundId);
    await withTransaction(tx => applyRummyAction(tx, { roundId: started.roundId, userId: humans[0], revision: round.state.revision, action: { type: 'draw', source: 'stock' } }));
    round = await readRummyRound(db, started.roundId);
    await withTransaction(tx => applyRummyAction(tx, { roundId: started.roundId, userId: humans[0], revision: round.state.revision, action: { type: 'discard', cardId: round.state.hands[humans[0]][0].id } }));
    assert.equal(await withTransaction(tx => advanceRummyBots(tx, started.roundId)), true);
    round = await readRummyRound(db, started.roundId);
    assert.ok(round.state.phase === 'settled' || round.state.turnUserId === humans[0]);
    for (let i = 0; i < 110 && round.state.phase !== 'settled'; i++) {
      assert.equal(round.state.turnUserId, humans[0]);
      await withTransaction(tx => applyRummyAction(tx, { roundId: started.roundId, userId: humans[0], revision: round.state.revision, action: { type: 'draw', source: 'stock' } }));
      round = await readRummyRound(db, started.roundId);
      if (round.state.phase === 'turn_discard') {
        const legal = round.state.hands[humans[0]].find(card => !rummyDiscardRestriction(round.state, humans[0], card));
        assert.ok(legal, 'test player must have a legal discard');
        await withTransaction(tx => applyRummyAction(tx, { roundId: started.roundId, userId: humans[0], revision: round.state.revision, action: { type: 'discard', cardId: legal.id } }));
      }
      await withTransaction(tx => advanceRummyBots(tx, started.roundId));
      round = await readRummyRound(db, started.roundId);
    }
    assert.equal(round.state.phase, 'settled');
    const after = Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id=1')).rows[0].balance);
    const humanAfter = Number((await db.execute({ sql: 'SELECT balance FROM game_point_wallets WHERE user_id=?', args: [humans[0]] })).rows[0].balance);
    assert.equal(after + humanAfter, before + humanBefore);
    const botIds = await rummyBotIds(db, room.id);
    for (const bot of botIds) {
      assert.equal(Number((await db.execute({ sql: 'SELECT balance FROM game_point_wallets WHERE user_id=?', args: [bot] })).rows[0]?.balance ?? 0), 0);
    }
  } finally { db.close(); }
});
