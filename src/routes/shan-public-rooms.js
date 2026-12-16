import { Router } from 'express';
import { z } from 'zod';
import { all, db, withTransaction } from '../db.js';
import { requireRole } from '../auth.js';
import { notFound } from '../errors.js';
import { config } from '../config.js';
import { onlineShanEnabled } from '../services/shan-online-public.js';
import { roomBankerBankroll } from '../services/shan-room.js';
import { shanPointsGameReady } from '../services/game-points.js';
import { closeAdminShanRoom, closePublicRoom, createPublicRoom, joinPublicRoom, listPublicRooms, publicRoom, startPublicRoomBot, updatePublicRoom }
  from '../services/shan-public-rooms.js';

// The admin's own rooms, and the lobby the players walk into.
//
// /public-rooms is the admin's: opening a room, naming it, saying whether the banker's stake is the
// house's figure (ရိုးရိုး) or whoever sits down names their own (VIP), and shutting it again.
// /lobby is what a player sees: the same rooms, to walk into without an invitation. A player's own
// room is private and invitation-only, and is none of this router's business (routes/shan-rooms.js).
export const router = Router();
const idSchema = z.coerce.number().int().positive();

// A Turso write connection can occasionally disappear between statements in a
// transaction. Public-room seating is idempotent (the member insert is
// INSERT OR IGNORE and an existing banker turn is retained), so retrying this
// particular operation is safe: a request that committed just before a lost
// response simply reads back the same seat on its next attempt.
const isTransientDatabaseError = (error) => /(?:fetch failed|UND_ERR|ECONN(?:RESET|REFUSED|TIMEDOUT)?|connect timeout|socket|database is locked|SQLITE_BUSY)/i
  .test(`${error?.code ?? ''} ${error?.message ?? ''} ${error?.cause?.code ?? ''} ${error?.cause?.message ?? ''}`);

async function joinPublicRoomReliably(roomId, userId) {
  let lastError;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await withTransaction((tx) => joinPublicRoom(tx, roomId, userId, { startBot: false }));
    } catch (error) {
      lastError = error;
      if (!isTransientDatabaseError(error) || attempt === 2) throw error;
      await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
    }
  }
  throw lastError;
}

// banker_mode: who banks this room — အလှည့်ကျ (rotation) or Bot တစ်ဦးတည်း (bot_only). The admin picks
// it per room when opening one, rather than once for the whole system (db/migrations/041).
const createSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  room_type: z.enum(['normal', 'vip']),
  banker_bankroll: z.number().int().min(50).max(1000000000).optional(),
  banker_mode: z.enum(['rotation', 'bot_only']).optional(),
}).strict();

const patchSchema = z.object({
  name: z.string().trim().max(60).optional(),
  room_type: z.enum(['normal', 'vip']).optional(),
  banker_bankroll: z.number().int().min(50).max(1000000000).optional(),
  banker_mode: z.enum(['rotation', 'bot_only']).optional(),
}).strict();

// The game has to be on for a player to walk in; the admin arranges its rooms either way, so that
// the tables are ready before the doors open.
async function gameEnabled(_req, _res, next) {
  const local = process.env.SHAN_LOCAL_GAME === '1' && process.env.NODE_ENV !== 'production' && config.dbUrl.startsWith('file:');
  if ((local && await shanPointsGameReady(db)) || await onlineShanEnabled(db)) return next();
  next(notFound());
}

router.get('/public-rooms', requireRole('admin'), async (_req, res) => res.json(await listPublicRooms(db)));

router.get('/rooms-admin', requireRole('admin'), async (_req, res) => {
  const rooms = await all(db, `SELECT r.id,r.owner_id,r.kind,r.room_type,
  r.status,r.created_at,r.expires_at,r.banker_bankroll,r.banker_mode,
  (SELECT value FROM settings WHERE key='shan_room_name:' || r.id) AS name,
  (SELECT COUNT(*) FROM shan_room_members m WHERE m.room_id=r.id) AS member_count,
  (SELECT t.hands_played FROM shan_banker_turns t WHERE t.room_id=r.id AND t.status='active') AS hands_played,
  (SELECT t.remaining_bankroll FROM shan_banker_turns t WHERE t.room_id=r.id AND t.status='active') AS remaining_bankroll,
  (SELECT t.banker_is_bot FROM shan_banker_turns t WHERE t.room_id=r.id AND t.status='active') AS banker_is_bot
  , CASE WHEN r.kind='public' OR EXISTS (SELECT 1 FROM settings s WHERE s.key IN ('shan_local_public_room','shan_online_public_room')
    AND s.value=CAST(r.id AS TEXT)) THEN 1 ELSE 0 END AS is_public
  FROM shan_rooms r WHERE r.status='open' ORDER BY r.id DESC`);
  res.json(await Promise.all(rooms.map(async room => room.is_public
    ? { ...room, banker_bankroll: await roomBankerBankroll(db, Number(room.id)) } : room)));
});

router.post('/rooms-admin/:roomId/close', requireRole('admin'), async (req, res) =>
  res.json(await withTransaction(tx => closeAdminShanRoom(tx, idSchema.parse(req.params.roomId)))));

router.post('/public-rooms', requireRole('admin'), async (req, res) => {
  const body = createSchema.parse(req.body);
  res.status(201).json(await withTransaction((tx) => createPublicRoom(tx, {
    adminId: req.user.id, name: body.name, roomType: body.room_type, bankerBankroll: body.banker_bankroll,
    bankerMode: body.banker_mode ?? 'rotation',
  })));
});

router.patch('/public-rooms/:roomId', requireRole('admin'), async (req, res) => {
  const roomId = idSchema.parse(req.params.roomId);
  const body = patchSchema.parse(req.body);
  res.json(await withTransaction((tx) => updatePublicRoom(tx, roomId, {
    name: body.name, roomType: body.room_type, bankerBankroll: body.banker_bankroll, bankerMode: body.banker_mode,
  })));
});

router.post('/public-rooms/:roomId/close', requireRole('admin'), async (req, res) => {
  const roomId = idSchema.parse(req.params.roomId);
  res.json(await withTransaction((tx) => closePublicRoom(tx, roomId)));
});

router.get('/lobby', requireRole('user', 'agent', 'master'), gameEnabled, async (_req, res) =>
  res.json(await listPublicRooms(db)));

router.post('/lobby/:roomId/join', requireRole('user', 'agent', 'master'), gameEnabled, async (req, res) => {
  const roomId = idSchema.parse(req.params.roomId);
  const joined = await joinPublicRoomReliably(roomId, req.user.id);
  // A seat must not disappear merely because the optional house-bot startup
  // hit a transient database error. The online clock retries this too.
  try {
    await withTransaction((tx) => startPublicRoomBot(tx, roomId));
  } catch (error) {
    console.error(`Shan public room ${roomId} bot startup failed after seating:`, error);
  }
  res.json({ ...joined, room: await publicRoom(db, roomId) });
});
