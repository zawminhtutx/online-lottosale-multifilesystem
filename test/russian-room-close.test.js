import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@libsql/client';
import { closeRussianRoom } from '../src/services/russian-rooms.js';

test('owner can close a room after the settled showdown, without interrupting an active hand', async () => {
  const db = createClient({ url: 'file::memory:' });
  try {
    await db.executeMultiple(`CREATE TABLE russian_rooms (id INTEGER PRIMARY KEY, owner_id INTEGER, kind TEXT, status TEXT, closed_at TEXT);
      CREATE TABLE russian_room_members (room_id INTEGER, user_id INTEGER);
      CREATE TABLE russian_games (id INTEGER PRIMARY KEY, room_id INTEGER, status TEXT, showdown_until_ms INTEGER, settled_at TEXT);
      INSERT INTO russian_rooms VALUES (1, 10, 'private', 'open', NULL);
      INSERT INTO russian_room_members VALUES (1, 10), (1, 11);
      INSERT INTO russian_games VALUES (1, 1, 'arranging', NULL, NULL);`);
    await assert.rejects(closeRussianRoom(db, 1, { userId: 11 }), /ဖွင့်ထားသူသာ/);
    await assert.rejects(closeRussianRoom(db, 1, { userId: 10 }), /ကစားနေသော/);
    await db.execute({ sql: "UPDATE russian_games SET status='showdown', showdown_until_ms=? WHERE id=1", args: [Date.now() + 60000] });
    await assert.rejects(closeRussianRoom(db, 1, { userId: 10 }), /ကစားနေသော/);
    await db.execute("UPDATE russian_games SET showdown_until_ms=1 WHERE id=1");
    assert.deepEqual(await closeRussianRoom(db, 1, { userId: 10 }), { ok: true });
    assert.equal((await db.execute('SELECT status FROM russian_games WHERE id=1')).rows[0].status, 'settled');
    assert.equal((await db.execute('SELECT status FROM russian_rooms WHERE id=1')).rows[0].status, 'closed');
    assert.equal(Number((await db.execute('SELECT COUNT(*) AS n FROM russian_room_members')).rows[0].n), 0);
  } finally { db.close(); }
});
