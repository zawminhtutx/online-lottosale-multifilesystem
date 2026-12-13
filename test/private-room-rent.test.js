import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@libsql/client';
import { closeExpiredPrivateRooms, privateRoomRentStatus, renewPrivateRoomRent, startPrivateRoomRent } from '../src/services/private-room-rent.js';

test('private room rent charges the payer once and accepts free time', async () => {
  const db = createClient({ url: 'file::memory:' });
  try {
    await db.executeMultiple(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE russian_rooms (id INTEGER PRIMARY KEY, owner_id INTEGER, kind TEXT, status TEXT);
      CREATE TABLE russian_room_members (room_id INTEGER, user_id INTEGER);
      CREATE TABLE game_point_wallets (user_id INTEGER PRIMARY KEY, balance INTEGER, updated_at TEXT);
      CREATE TABLE game_point_transactions (user_id INTEGER, delta INTEGER, balance_after INTEGER, type TEXT, request_id TEXT, note TEXT);
      INSERT INTO settings(key,value) VALUES ('game_points_enabled','1'),('russian_room_hour_price','10');
      INSERT INTO russian_rooms VALUES (1,1,'private','open');
      INSERT INTO russian_room_members VALUES (1,1),(1,2);
      INSERT INTO game_point_wallets VALUES (1,100,NULL),(2,100,NULL);`);
    const write = async (fn) => { const tx = await db.transaction('write'); try { const result = await fn(tx); await tx.commit(); return result; } catch (e) { await tx.rollback(); throw e; } finally { tx.close(); } };
    const initial = await write(tx => startPrivateRoomRent(tx, { game: 'russian', roomId: 1, userId: 1, hours: 2, expectedPrice: 10, now: 1000 }));
    assert.equal(initial.points, 20);
    const renewal = { game: 'russian', roomId: 1, userId: 2, hours: 1, expectedPrice: 10, expectedExpiry: initial.expires_at_ms, now: 2000 };
    await assert.rejects(write(tx => renewPrivateRoomRent(tx, { ...renewal, userId: 3 })), /player/);
    await assert.rejects(write(tx => renewPrivateRoomRent(tx, { ...renewal, expectedPrice: 11 })), /ပြောင်းလဲ/);
    assert.equal((await write(tx => renewPrivateRoomRent(tx, renewal))).points, 10);
    await assert.rejects(write(tx => renewPrivateRoomRent(tx, renewal)), /ဆက်ယူပြီး/);
    assert.equal(Number((await db.execute('SELECT balance FROM game_point_wallets WHERE user_id=2')).rows[0].balance), 90);
    await db.execute('UPDATE game_point_wallets SET balance=0 WHERE user_id=2');
    const beforeInsufficient = await privateRoomRentStatus(db, 'russian', 1);
    await assert.rejects(write(tx => renewPrivateRoomRent(tx, { ...renewal, expectedExpiry: beforeInsufficient.expires_at_ms })), /Insufficient/);
    assert.equal((await privateRoomRentStatus(db, 'russian', 1)).expires_at_ms, beforeInsufficient.expires_at_ms);
    await db.execute("UPDATE settings SET value='0' WHERE key='russian_room_hour_price'");
    const current = await privateRoomRentStatus(db, 'russian', 1);
    assert.equal((await write(tx => renewPrivateRoomRent(tx, { ...renewal, expectedExpiry: current.expires_at_ms, expectedPrice: 0 }))).points, 0);
  } finally { db.close(); }
});

test('expiry waits for live games across all rented games, then closes only private rooms', async () => {
  const db = createClient({ url: 'file::memory:' });
  try {
    await db.executeMultiple(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE russian_rooms (id INTEGER PRIMARY KEY, kind TEXT, status TEXT);
      CREATE TABLE russian_room_members (room_id INTEGER, user_id INTEGER);
      CREATE TABLE russian_games (id INTEGER PRIMARY KEY, room_id INTEGER, status TEXT, showdown_until_ms INTEGER, settled_at TEXT);
      CREATE TABLE big2_rooms (id INTEGER PRIMARY KEY, kind TEXT, status TEXT);
      CREATE TABLE big2_room_members (room_id INTEGER, user_id INTEGER);
      CREATE TABLE big2_games (id INTEGER PRIMARY KEY, room_id INTEGER, status TEXT);
      CREATE TABLE myanmar_rummy_rooms (id INTEGER PRIMARY KEY, kind TEXT, status TEXT);
      CREATE TABLE myanmar_rummy_members (room_id INTEGER, user_id INTEGER);
      CREATE TABLE myanmar_rummy_rounds (id INTEGER PRIMARY KEY, room_id INTEGER, phase TEXT);
      CREATE TABLE boogyi_rooms (id INTEGER PRIMARY KEY, kind TEXT, status TEXT);
      CREATE TABLE boogyi_room_members (room_id INTEGER, user_id INTEGER);
      CREATE TABLE boogyi_games (id INTEGER PRIMARY KEY, room_id INTEGER, status TEXT, showdown_until_ms INTEGER, settled_at TEXT);
      INSERT INTO russian_rooms VALUES(1,'private','open'); INSERT INTO russian_room_members VALUES(1,1);
      INSERT INTO big2_rooms VALUES(1,'private','open'),(2,'public','open'); INSERT INTO big2_room_members VALUES(1,1);
      INSERT INTO myanmar_rummy_rooms VALUES(1,'private','open'); INSERT INTO myanmar_rummy_members VALUES(1,1);
      INSERT INTO boogyi_rooms VALUES(1,'private','open'); INSERT INTO boogyi_room_members VALUES(1,1);
      INSERT INTO russian_games VALUES(1,1,'arranging',NULL,NULL); INSERT INTO big2_games VALUES(1,1,'playing');
      INSERT INTO myanmar_rummy_rounds VALUES(1,1,'turn_draw');
      INSERT INTO boogyi_games VALUES(1,1,'betting',NULL,NULL);
      INSERT INTO settings(key,value) VALUES ('private_room_expiry:russian:1','10'),('private_room_expiry:big2:1','10'),
        ('private_room_expiry:big2:2','10'),('private_room_expiry:rummy:1','10'),('private_room_expiry:boogyi:1','10');`);
    const transact = async fn => { const tx = await db.transaction('write'); try { const result = await fn(tx); await tx.commit(); return result; } catch (e) { await tx.rollback(); throw e; } finally { tx.close(); } };
    await closeExpiredPrivateRooms(20, { client: db, transact });
    for (const table of ['russian_rooms', 'big2_rooms', 'myanmar_rummy_rooms', 'boogyi_rooms']) assert.equal((await db.execute(`SELECT status FROM ${table} WHERE id=1`)).rows[0].status, 'open');
    await db.executeMultiple("UPDATE russian_games SET status='showdown',showdown_until_ms=19; UPDATE big2_games SET status='settled'; UPDATE myanmar_rummy_rounds SET phase='settled'; UPDATE boogyi_games SET status='settled';");
    await closeExpiredPrivateRooms(20, { client: db, transact });
    for (const table of ['russian_rooms', 'big2_rooms', 'myanmar_rummy_rooms', 'boogyi_rooms']) assert.equal((await db.execute(`SELECT status FROM ${table} WHERE id=1`)).rows[0].status, 'closed');
    assert.equal((await db.execute('SELECT status FROM big2_rooms WHERE id=2')).rows[0].status, 'open');
  } finally { db.close(); }
});
