// Live updates over WebSocket (/ws?token=<JWT>): the server pushes small change notices such as
// { type: 'terms' } and clients reload what they show, so a term the admin opens appears on the
// online web app without a refresh. Notices carry no data — clients re-fetch through the API,
// which applies the usual permissions.
import { WebSocketServer } from 'ws';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import { config, isAllowedOrigin } from './config.js';
import { db, one } from './db.js';
import { onlineShanEnabled } from './services/shan-online-public.js';
import { renewShanPresence } from './services/shan-online-presence.js';

let wss = null;

export function attachLive(server) {
  wss = new WebSocketServer({ server, path: '/ws', maxPayload: 1024 });

  wss.on('connection', async (socket, req) => {
    socket.pongTimer = null;
    socket.on('pong', () => { clearTimeout(socket.pongTimer); socket.pongTimer = null; });
    socket.on('close', () => { clearTimeout(socket.pongTimer); socket.pongTimer = null; });
    socket.on('error', () => {});
    try {
      const origin = req.headers.origin;
      if (origin && !isAllowedOrigin(origin, req)) throw new Error('origin');
      const token = new URL(req.url, 'http://x').searchParams.get('token');
      const { sub } = jwt.verify(token ?? '', config.jwtSecret);
      const user = await one(db, 'SELECT id, status FROM users WHERE id = ?', [Number(sub)]);
      if (!user || user.status !== 'active') throw new Error('inactive');
      socket.userId = user.id;
      const gameRoom = new URL(req.url, 'http://x').searchParams.get('scope') === 'game-room';
      if (gameRoom) {
        const sessionId = `game-room:${randomUUID()}`;
        let pending = renewShanPresence(db, sessionId, user.id, Date.now() + 70000);
        await pending;
        if (socket.readyState === socket.OPEN) broadcast('game_room_presence');
        socket.on('pong', () => {
          pending = pending.then(() => socket.readyState === socket.OPEN
            ? renewShanPresence(db, sessionId, user.id, Date.now() + 70000) : undefined)
            .catch((error) => console.error('Game room presence renewal failed:', error));
        });
        const cleanup = () => {
          pending.then(() => db.execute({ sql: 'DELETE FROM shan_presence_sessions WHERE session_id = ?', args: [sessionId] }))
            .then(() => broadcast('game_room_presence'))
            .catch((error) => console.error('Game room presence cleanup failed:', error));
        };
        socket.on('close', cleanup);
        if (socket.readyState !== socket.OPEN) cleanup();
        return;
      }
      if (await onlineShanEnabled(db)) {
        const sessionId = `ws:${randomUUID()}`;
        await renewShanPresence(db, sessionId, user.id, Date.now() + 70000);
        let lastRenewedAt = Date.now();
        let pendingRenewal = Promise.resolve();
        socket.on('pong', () => {
          const now = Date.now();
          if (now - lastRenewedAt < 30000) return;
          lastRenewedAt = now;
          pendingRenewal = pendingRenewal.then(() => socket.readyState === socket.OPEN
            ? renewShanPresence(db, sessionId, user.id, Date.now() + 70000) : undefined)
            .catch((error) => { lastRenewedAt = 0; console.error('Shan presence renewal failed:', error); });
        });
        socket.on('close', () => {
          pendingRenewal.then(() => db.execute({ sql: 'DELETE FROM shan_presence_sessions WHERE session_id = ?', args: [sessionId] }))
            .catch((error) => console.error('Shan presence cleanup failed:', error));
        });
        if (socket.readyState !== socket.OPEN) await db.execute({ sql: 'DELETE FROM shan_presence_sessions WHERE session_id = ?', args: [sessionId] });
      }
    } catch {
      socket.close(4401, 'Unauthorized');
    }
  });

  // Check every ten seconds and allow five seconds for the pong.
  const heartbeat = setInterval(() => {
    for (const socket of wss.clients) {
      if (socket.readyState !== socket.OPEN || socket.pongTimer) continue;
      socket.pongTimer = setTimeout(() => socket.terminate(), 5000);
      socket.pongTimer.unref();
      socket.ping();
    }
  }, 10000);
  heartbeat.unref();
  wss.on('close', () => clearInterval(heartbeat));
  return wss;
}

// Drops every live connection (shutdown, tests) — http.Server#close waits for upgraded sockets.
export function closeLive() {
  if (!wss) return;
  for (const socket of wss.clients) socket.terminate();
  wss.close();
  wss = null;
}

// A user with several devices appears once; unauthenticated and closed sockets
// are never reported as online.
export function onlineUserIds() {
  if (!wss) return [];
  return [...new Set([...wss.clients]
    .filter((socket) => socket.readyState === socket.OPEN && Number.isSafeInteger(socket.userId))
    .map((socket) => socket.userId))];
}

// Tells every signed-in client that something changed, e.g. broadcast('terms', { id }).
export function broadcast(type, extra = {}) {
  if (!wss) return;
  const message = JSON.stringify({ type, ...extra, at: Date.now() });
  for (const socket of wss.clients) {
    if (socket.readyState === socket.OPEN && socket.userId) socket.send(message);
  }
}

// Send room notices only to authenticated current members, never every client.
export function notifyUsers(userIds, type, extra = {}) {
  if (!wss) return;
  const recipients = new Set(userIds);
  const message = JSON.stringify({ type, ...extra, at: Date.now() });
  for (const socket of wss.clients) {
    if (socket.readyState === socket.OPEN && recipients.has(socket.userId)) socket.send(message);
  }
}
