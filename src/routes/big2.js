import { Router } from 'express';
import { z } from 'zod';
import { all, db, one, withTransaction } from '../db.js';
import { requireRole } from '../auth.js';
import { notFound } from '../errors.js';
import { gamePointBalance } from '../services/game-points.js';
import { privateRoomRentTerms, startPrivateRoomRent } from '../services/private-room-rent.js';
import { big2Enabled, big2Settings, saveBig2Settings } from '../services/big2-settings.js';
import {
  big2Lobby, big2Room, big2RoomTerms, closeBig2Room, createBig2Room, joinBig2Room, leaveBig2Room, openBig2Rooms,
  updateBig2Room, updatePrivateBig2Room,
} from '../services/big2-rooms.js';
import { renewBig2Presence } from '../services/big2-presence.js';
import {
  advanceBig2Bots, advanceBig2IfIdle, big2GameResult, passBig2, playBig2Cards, publicGame, resumeBig2Seat,
  startBig2Game,
} from '../services/big2-game.js';

// Big 2 over the wire. The players' half needs the game switched on; the admin's half arranges it
// either way, so that the tables are ready before the doors open — the same split as the other
// game's rooms (routes/shan-public-rooms.js).
export const router = Router();

const idSchema = z.coerce.number().int().positive();
const cardSchema = z.object({
  rank: z.enum(['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2']),
  suit: z.enum(['diamonds', 'clubs', 'hearts', 'spades']),
}).strict();

// ---------------------------------------------------------------- the admin's half

router.get('/big2/settings', requireRole('admin'), async (_req, res) => res.json(await big2Settings(db)));

router.put('/big2/settings', requireRole('admin'), async (req, res) => {
  const patch = z.object({
    enabled: z.boolean().optional(),
    per_card: z.number().int().optional(),
    per_card_max: z.number().int().optional(),
    base_stake: z.number().int().optional(),
    base_stake_max: z.number().int().optional(),
    settle_all: z.boolean().optional(),
    fee_percent: z.number().int().optional(),
    turn_seconds: z.number().int().optional(),
  }).strict().parse(req.body);
  res.json(await withTransaction((tx) => saveBig2Settings(tx, patch)));
});

router.get('/big2/rooms-admin', requireRole('admin'), async (_req, res) => res.json(await openBig2Rooms(db)));

const roomBody = {
  name: z.string().trim().max(60).optional(),
  seats: z.number().int().min(2).max(4).optional(),
  per_card: z.number().int().min(0).optional(),
  base_stake: z.number().int().min(0).optional(),
  settle_all: z.boolean().optional(),
};

router.post('/big2/rooms-admin', requireRole('admin'), async (req, res) => {
  const body = z.object(roomBody).strict().parse(req.body);
  const settings = await big2Settings(db);
  res.status(201).json(await withTransaction((tx) => createBig2Room(tx, {
    userId: req.user.id, kind: 'public', name: body.name,
    seats: body.seats ?? 4,
    perCard: body.per_card ?? settings.per_card,
    baseStake: body.base_stake ?? settings.base_stake,
    settleAll: body.settle_all ?? settings.settle_all,
  })));
});

router.patch('/big2/rooms-admin/:roomId', requireRole('admin'), async (req, res) => {
  const roomId = idSchema.parse(req.params.roomId);
  const body = z.object(roomBody).strict().parse(req.body);
  res.json(await withTransaction((tx) => updateBig2Room(tx, roomId, {
    name: body.name, seats: body.seats, perCard: body.per_card, baseStake: body.base_stake, settleAll: body.settle_all,
  })));
});

router.post('/big2/rooms-admin/:roomId/close', requireRole('admin'), async (req, res) => {
  const roomId = idSchema.parse(req.params.roomId);
  res.json(await withTransaction((tx) => closeBig2Room(tx, roomId, { admin: true })));
});

// ---------------------------------------------------------------- the players' half

const players = Router();
players.use(requireRole('user', 'agent', 'master'));
players.use(async (_req, _res, next) => {
  if (await big2Enabled(db)) return next();
  next(notFound());
});

// What the game is, before any table is opened: whether it is on, and what a table may be played for.
players.get('/features', async (_req, res) => res.json({ enabled: true, terms: await big2RoomTerms(db), rent: await privateRoomRentTerms(db, 'big2') }));

players.get('/rooms', async (req, res) => res.json(await big2Lobby(db, req.user.id)));

players.post('/rooms', async (req, res) => {
  const body = z.object({
    name: z.string().trim().min(1).max(60).optional(),
    seats: z.number().int().min(2).max(4).optional(),
    per_card: z.number().int().min(0).optional(),
    base_stake: z.number().int().min(0).optional(),
    settle_all: z.boolean().optional(),
    rent_hours: z.number().int().min(1).max(24).optional(),
    rent_price: z.number().int().min(0).safe().optional(),
  }).strict().parse(req.body);
  const terms = await big2RoomTerms(db);
  res.status(201).json(await withTransaction(async (tx) => { const room = await createBig2Room(tx, {
    userId: req.user.id, name: body.name,
    seats: body.seats ?? 4,
    perCard: body.per_card ?? terms.per_card,
    baseStake: body.base_stake ?? terms.base_stake,
    settleAll: body.settle_all ?? terms.settle_all,
  });
    await startPrivateRoomRent(tx, { game: 'big2', roomId: room.id, userId: req.user.id, hours: body.rent_hours ?? 1, expectedPrice: body.rent_price ?? 0 });
    return room;
  }));
});

// Owner edits stakes/rules between games; next deal uses the new figures.
players.patch('/rooms/:roomId', async (req, res) => {
  const roomId = idSchema.parse(req.params.roomId);
  const body = z.object(roomBody).strict().parse(req.body);
  res.json(await withTransaction((tx) => updatePrivateBig2Room(tx, roomId, req.user.id, {
    name: body.name, seats: body.seats, perCard: body.per_card, baseStake: body.base_stake, settleAll: body.settle_all,
  })));
});

players.post('/rooms/:roomId/join', async (req, res) =>
  res.json(await withTransaction((tx) => joinBig2Room(tx, idSchema.parse(req.params.roomId), req.user.id))));

players.post('/rooms/:roomId/leave', async (req, res) =>
  res.json(await withTransaction((tx) => leaveBig2Room(tx, idSchema.parse(req.params.roomId), req.user.id))));

players.post('/rooms/:roomId/close', async (req, res) =>
  res.json(await withTransaction((tx) => closeBig2Room(tx, idSchema.parse(req.params.roomId), { userId: req.user.id }))));

// The table: who is sitting at it, what it is played for, and the game in it if there is one. Every
// player's own view, so each is shown their own cards and everybody else's count — and a move the
// table has been waiting on past its window is taken here, which is what keeps a game moving when
// somebody walks away from their phone (services/big2-game.js).
players.get('/rooms/:roomId/table', async (req, res) => {
  const roomId = idSchema.parse(req.params.roomId);
  const seated = await one(db, `SELECT m.user_id FROM big2_room_members m JOIN big2_rooms r ON r.id = m.room_id
    WHERE m.room_id = ? AND m.user_id = ? AND r.status = 'open'`, [roomId, req.user.id]);
  const room = await big2Room(db, roomId);
  if (!room || room.status !== 'open') throw notFound('Room not found');
  // Foreground table polling renews presence so a temporary WS drop cannot ghost-kick.
  if (seated) await renewBig2Presence(db, roomId, req.user.id).catch(() => null);
  if (room.playing) {
    // The table moves itself on when it is read: a seat that has let its window run out is stood
    // in for, and every bot — the house's own and the ones standing in — takes its turn. Reading
    // is not how a player takes their seat back; asking for it is (POST /games/:id/resume).
    await withTransaction((tx) => advanceBig2IfIdle(tx, room.game_id)).catch(() => null);
    await withTransaction((tx) => advanceBig2Bots(tx, room.game_id)).catch(() => null);
  }

  const members = await all(db, `SELECT u.id, u.username, u.name, u.name_mm FROM big2_room_members m
    JOIN users u ON u.id = m.user_id WHERE m.room_id = ? ORDER BY m.joined_at, u.id`, [roomId]);
  const balances = new Map();
  for (const member of members) balances.set(member.id, await gamePointBalance(db, member.id));
  const game = room.game_id
    ? await one(db, `SELECT id, room_id, status, per_card, base_stake, settle_all, fee_percent, private_state
        FROM big2_games WHERE id = ?`, [room.game_id])
    : null;
  const last = await one(db, `SELECT id FROM big2_games WHERE room_id = ? AND status = 'settled'
    ORDER BY id DESC LIMIT 1`, [roomId]);
  res.json({
    room,
    joined: Boolean(seated),
    members: members.map((member) => ({ ...member, points: balances.get(member.id) ?? 0 })),
    game: game ? publicGame(JSON.parse(game.private_state), game, req.user.id) : null,
    last_result: last ? await big2GameResult(db, last.id) : null,
    my_points: await gamePointBalance(db, req.user.id),
  });
});

players.post('/rooms/:roomId/start', async (req, res) => {
  const roomId = idSchema.parse(req.params.roomId);
  const started = await withTransaction((tx) => startBig2Game(tx, { roomId, userId: req.user.id }));
  // The opening hand may be a bot's, and so may the ones after it: their moves are taken before the
  // player is shown the table, so it never opens on somebody else's turn.
  await withTransaction((tx) => advanceBig2Bots(tx, started.game.id)).catch(() => null);
  const game = await one(db, `SELECT id, room_id, status, per_card, base_stake, settle_all, fee_percent, private_state
    FROM big2_games WHERE id = ?`, [started.game.id]);
  res.status(201).json(publicGame(JSON.parse(game.private_state), game, req.user.id));
});

players.post('/games/:gameId/play', async (req, res) => {
  const gameId = idSchema.parse(req.params.gameId);
  const { cards } = z.object({ cards: z.array(cardSchema).min(1).max(5) }).strict().parse(req.body);
  const played = await withTransaction((tx) => playBig2Cards(tx, { gameId, userId: req.user.id, cards }));
  // The bots answer at once, so the player's next turn is waiting for them when they look.
  if (!played.finished) await withTransaction((tx) => advanceBig2Bots(tx, gameId)).catch(() => null);
  res.json(played);
});

players.post('/games/:gameId/pass', async (req, res) => {
  const gameId = idSchema.parse(req.params.gameId);
  const passed = await withTransaction((tx) => passBig2(tx, { gameId, userId: req.user.id }));
  await withTransaction((tx) => advanceBig2Bots(tx, gameId)).catch(() => null);
  res.json(passed);
});

// ပြန်ကစားမည်: the player is back and wants their seat. Whatever was standing in for it stops and
// the next move is theirs, with a fresh window (services/big2-game.js).
players.post('/games/:gameId/resume', async (req, res) => {
  const gameId = idSchema.parse(req.params.gameId);
  res.json(await withTransaction((tx) => resumeBig2Seat(tx, gameId, req.user.id)));
});

players.get('/games/:gameId/result', async (req, res) => {
  const result = await big2GameResult(db, idSchema.parse(req.params.gameId));
  if (!result) throw notFound('Game not found');
  res.json(result);
});

router.use('/big2', players);
