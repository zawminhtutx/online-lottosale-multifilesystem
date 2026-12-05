import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createShanPresence, socketIoHeartbeat } from '../docs/examples/shan-socketio-presence.js';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function fixture() {
  const io = new EventEmitter();
  const queries = [], restored = [], disconnected = [], errors = [];
  const db = { execute: async (query) => { queries.push(query); } };
  const rooms = {
    recoverAfterRestart: async () => {},
    restorePlayer: async ({ userId }) => { restored.push(userId); return { roomId: 4, playerView: { ownCards: ['private'] } }; },
    disconnectPlayer: async ({ userId, isOnline }) => { if (!isOnline()) disconnected.push(userId); },
  };
  const presence = createShanPresence({ io, db, rooms, graceMs: 20, logger: { error: (...args) => errors.push(args) } });
  presence.attach();
  function connect(userId, id) {
    const socket = new EventEmitter();
    Object.assign(socket, {
      id, data: { userId }, connected: true, joined: [], sent: [],
      join: async (room) => socket.joined.push(room),
      disconnect: () => { socket.connected = false; socket.emit('disconnect'); },
    });
    const originalEmit = socket.emit.bind(socket);
    socket.emit = (event, ...args) => {
      if (event === 'table_state') socket.sent.push(args[0]);
      return originalEmit(event, ...args);
    };
    io.emit('connection', socket);
    return socket;
  }
  return { presence, queries, restored, disconnected, errors, connect };
}

test('socket heartbeat and startup cleanup are configured explicitly', async () => {
  const f = fixture();
  assert.deepEqual(socketIoHeartbeat, { pingInterval: 10000, pingTimeout: 5000 });
  await f.presence.startup();
  assert.match(f.queries[0], /UPDATE users SET is_online = 0/);
  f.presence.close();
});

test('reconnect during grace restores the room and does not remove the player', async () => {
  const f = fixture();
  const first = f.connect(3, 'a');
  await wait(5);
  first.disconnect();
  await wait(5);
  const second = f.connect(3, 'b');
  await wait(40);
  assert.deepEqual(f.disconnected, []);
  assert.deepEqual(second.joined, ['shan:4']);
  assert.deepEqual(second.sent, [{ ownCards: ['private'] }]);
  assert.equal(f.presence.isOnline(3), true);
  f.presence.close();
});

test('only the last device disconnect starts cleanup, which runs once', async () => {
  const f = fixture();
  const a = f.connect(7, 'a'), b = f.connect(7, 'b');
  await wait(5);
  a.disconnect();
  await wait(30);
  assert.deepEqual(f.disconnected, []);
  b.disconnect();
  await wait(40);
  assert.deepEqual(f.disconnected, [7]);
  assert.equal(f.queries.filter((q) => q.args?.[0] === 0).length, 1);
  assert.deepEqual(f.errors, []);
  f.presence.close();
});
