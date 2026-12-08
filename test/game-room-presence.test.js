import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import WebSocket from 'ws';
import { applyLateUserColumns } from './helpers/late-user-columns.js';

const dir = mkdtempSync(join(tmpdir(), 'game-presence-'));
process.env.TURSO_DATABASE_URL = pathToFileURL(join(dir, 'test.db')).href;
delete process.env.TURSO_AUTH_TOKEN;
process.env.JWT_SECRET = 'isolated-game-presence-secret';
const { db } = await import('../src/db.js');
const { app } = await import('../src/app.js');
const { attachLive, closeLive } = await import('../src/live.js');
const { signToken } = await import('../src/auth.js');

test('game room WebSocket join and exit update the online list without changing app presence', async () => {
  let server;
  const sockets = [];
  try {
    for (const file of ['db/schema.sql', 'db/seed.sql', 'db/migrations/033_shan_presence.sql']) {
      await db.executeMultiple(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'));
    }
    await applyLateUserColumns(db);
    const users = [];
    for (const name of ['room-a', 'room-b']) {
      users.push((await db.execute({ sql: "INSERT INTO users(username,password_hash,role,name) VALUES (?, 'unused', 'user', ?) RETURNING id, role", args: [name, name] })).rows[0]);
    }
    server = app.listen(0, '127.0.0.1');
    attachLive(server);
    await new Promise((resolve) => server.once('listening', resolve));
    const port = server.address().port;
    const token = users.map(signToken);
    const connect = (index, scope = '') => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${token[index]}${scope ? '&scope=game-room' : ''}`);
      sockets.push(ws);
      return ws;
    };
    const notice = (ws) => new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('presence notice timed out')), 5000);
      ws.once('message', (message) => { clearTimeout(timeout); resolve(JSON.parse(message)); });
    });
    const observer = connect(0, true);
    assert.equal((await notice(observer)).type, 'game_room_presence');
    const appSocket = connect(1);
    await new Promise((resolve) => appSocket.once('open', resolve));
    const joinedNotice = notice(observer);
    const second = connect(1, true);
    assert.equal((await joinedNotice).type, 'game_room_presence');
    const online = async () => (await (await fetch(`http://127.0.0.1:${port}/api/shan/online`,
      { headers: { authorization: `Bearer ${token[0]}` } })).json()).map((row) => row.username);
    assert.deepEqual(await online(), ['room-b']);
    const anotherJoin = notice(observer);
    const otherDevice = connect(1, true);
    assert.equal((await anotherJoin).type, 'game_room_presence');
    const leftNotice = notice(observer);
    second.close();
    assert.equal((await leftNotice).type, 'game_room_presence');
    assert.deepEqual(await online(), ['room-b']);
    const lastDeviceLeft = notice(observer);
    otherDevice.close();
    assert.equal((await lastDeviceLeft).type, 'game_room_presence');
    assert.deepEqual(await online(), []);
    assert.equal(appSocket.readyState, WebSocket.OPEN);
  } finally {
    for (const socket of sockets) socket.terminate();
    closeLive();
    if (server) await new Promise((resolve) => server.close(resolve));
    await new Promise((resolve) => setTimeout(resolve, 50));
    db.close();
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows file handles */ }
  }
});
