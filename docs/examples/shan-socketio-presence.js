// Integration template: single Socket.IO server process. See the accompanying README.
// Room mutations must be transactional/idempotent and coordinated with reconnects.
export const socketIoHeartbeat = { pingInterval: 10_000, pingTimeout: 5_000 };

export function createShanPresence({ io, db, rooms, logger = console, graceMs = 15_000, standDelayMs = 2_000 }) {
  // A user can have multiple devices/tabs; only the last disconnect starts a timer.
  const users = new Map(); // userId -> { sockets: Set, timer, epoch, queue }
  let closed = false;
  const stateFor = (id) => {
    if (!users.has(id)) users.set(id, { sockets: new Set(), timer: null, epoch: 0, queue: Promise.resolve() });
    return users.get(id);
  };
  const enqueue = (state, fn) => {
    const task = state.queue.then(fn);
    state.queue = task.catch((error) => logger.error('Shan presence operation failed', error));
    return task;
  };
  const online = (id) => (users.get(id)?.sockets.size ?? 0) > 0;
  const cancel = (state) => { if (state.timer) clearTimeout(state.timer); state.timer = null; };

  // Customize table/column names after verifying your schema. Run ONLY for a single
  // server instance before accepting connections; never reset another instance's users.
  async function startup() {
    await db.execute('UPDATE users SET is_online = 0 WHERE is_online <> 0');
    // Required adapter hook: recover persisted active rounds after a process crash.
    await rooms.recoverAfterRestart();
  }

  async function writePresence(userId, isOnline) {
    await db.execute({
      sql: 'UPDATE users SET is_online = ?, last_seen = unixepoch() WHERE id = ?',
      args: [isOnline ? 1 : 0, userId],
    });
  }

  // The adapter checks online() inside its room lock/transaction immediately before
  // each mutation. It must use durable timers/jobs for post-round cleanup and stand.
  async function handleShanKoeMeeDisconnect(userId) {
    await rooms.disconnectPlayer({ userId, isOnline: () => online(userId), standDelayMs, io });
  }

  function scheduleDisconnect(userId, state, delay = graceMs) {
    cancel(state);
    const epoch = state.epoch;
    state.timer = setTimeout(() => {
      state.timer = null;
      void enqueue(state, async () => {
        if (closed || state.sockets.size || state.epoch !== epoch) return;
        try {
          await writePresence(userId, false);
          if (state.sockets.size || state.epoch !== epoch) return;
          await handleShanKoeMeeDisconnect(userId);
          if (!state.sockets.size && state.epoch === epoch) users.delete(userId);
        } catch (error) {
          logger.error('Disconnect cleanup failed; retrying', error);
          if (!closed && !state.sockets.size && state.epoch === epoch) scheduleDisconnect(userId, state, 5_000);
        }
      });
    }, delay);
    state.timer.unref?.();
  }

  // Authentication middleware MUST populate socket.data.userId from a verified token.
  function onConnection(socket) {
    const userId = socket.data.userId;
    if (userId === undefined || userId === null) { socket.disconnect(true); return; }
    const state = stateFor(userId);
    state.sockets.add(socket.id);
    state.epoch++;
    cancel(state);
    socket.on('disconnect', () => {
      state.sockets.delete(socket.id);
      if (!state.sockets.size && !closed) { state.epoch++; scheduleDisconnect(userId, state); }
    });
    void enqueue(state, async () => {
      if (!socket.connected || closed) return;
      try {
        await writePresence(userId, true);
        if (!socket.connected || closed) return;
        // Adapter must authorize room membership, clear disconnect markers under
        // the same room lock, and return only the state visible to this user.
        const restored = await rooms.restorePlayer({ userId, socket, isOnline: () => online(userId) });
        if (restored && socket.connected) {
          await socket.join(`shan:${restored.roomId}`);
          socket.emit('table_state', restored.playerView);
        }
      } catch (error) {
        logger.error('Presence connection setup failed', error);
        socket.disconnect(true);
      }
    });
  }

  function attach() { io.on('connection', onConnection); }
  function close() {
    closed = true;
    io.off('connection', onConnection);
    for (const state of users.values()) cancel(state);
  }
  return { startup, attach, close, isOnline: online, handleShanKoeMeeDisconnect };
}
