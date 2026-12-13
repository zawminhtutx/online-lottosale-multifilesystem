import { Router } from 'express';
import { z } from 'zod';
import { all, db, one, withTransaction } from '../db.js';
import { requireRole } from '../auth.js';
import { notFound } from '../errors.js';
import { gamePointBalance } from '../services/game-points.js';
import { privateRoomRentTerms, startPrivateRoomRent } from '../services/private-room-rent.js';
import {
  boogyiEnabled, boogyiPayoutRates, boogyiSettings, saveBoogyiSettings,
} from '../services/boogyi-settings.js';
import {
  boogyiLobby, boogyiRoom, boogyiRoomTerms, closeBoogyiRoom, createBoogyiRoom, joinBoogyiRoom,
  leaveBoogyiRoom, openBoogyiRooms, updateBoogyiRoom, updatePrivateBoogyiRoom,
} from '../services/boogyi-rooms.js';
import {
  advanceBoogyiGame, arrangeBoogyi, boogyiGameResult, closeBoogyiResult, getPublicBoogyiGame,
  placeBoogyiBet, publicBoogyiGame, setBoogyiBankerWant, startBoogyiGame,
} from '../services/boogyi-game.js';
import { renewBoogyiPresence } from '../services/boogyi-presence.js';

export const router = Router();

const idSchema = z.coerce.number().int().positive();
const cardSchema = z.object({
  rank: z.enum(['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K']),
  suit: z.enum(['diamonds', 'clubs', 'hearts', 'spades']),
}).strict();

// ---------------------------------------------------------------- admin

router.get('/boogyi/settings', requireRole('admin'), async (_req, res) => res.json(await boogyiSettings(db)));

router.put('/boogyi/settings', requireRole('admin'), async (req, res) => {
  const patch = z.object({
    enabled: z.boolean().optional(),
    seats: z.number().int().optional(),
    bet_min: z.number().int().optional(),
    bet_max: z.number().int().optional(),
    arrange_seconds: z.number().int().optional(),
    banker_ask_seconds: z.number().int().optional(),
    betting_seconds: z.number().int().optional(),
    showdown_seconds: z.number().int().optional(),
    fee_percent: z.number().int().min(0).max(100).optional(),
    suit_or_pair_times: z.number().int().optional(),
    suited_five_times: z.number().int().optional(),
    bu_lay_times: z.number().int().optional(),
    boogyi_times: z.number().int().optional(),
  }).strict().parse(req.body);
  res.json(await withTransaction((tx) => saveBoogyiSettings(tx, patch)));
});

router.get('/boogyi/rooms-admin', requireRole('admin'), async (_req, res) => res.json(await openBoogyiRooms(db)));

const roomBody = {
  name: z.string().trim().max(60).optional(),
  seats: z.number().int().min(2).max(6).optional(),
  bet_min: z.number().int().min(0).optional(),
  bet_max: z.number().int().min(0).optional(),
};

router.post('/boogyi/rooms-admin', requireRole('admin'), async (req, res) => {
  const body = z.object(roomBody).strict().parse(req.body);
  const settings = await boogyiSettings(db);
  res.status(201).json(await withTransaction((tx) => createBoogyiRoom(tx, {
    userId: req.user.id, kind: 'public', name: body.name,
    seats: body.seats ?? settings.seats,
    betMin: body.bet_min ?? settings.bet_min,
    betMax: body.bet_max ?? settings.bet_max,
  })));
});

router.patch('/boogyi/rooms-admin/:roomId', requireRole('admin'), async (req, res) => {
  const roomId = idSchema.parse(req.params.roomId);
  const body = z.object(roomBody).strict().parse(req.body);
  res.json(await withTransaction((tx) => updateBoogyiRoom(tx, roomId, {
    name: body.name, seats: body.seats, betMin: body.bet_min, betMax: body.bet_max,
  })));
});

router.post('/boogyi/rooms-admin/:roomId/close', requireRole('admin'), async (req, res) => {
  const roomId = idSchema.parse(req.params.roomId);
  res.json(await withTransaction((tx) => closeBoogyiRoom(tx, roomId, { admin: true })));
});

// ---------------------------------------------------------------- players

const players = Router();
players.use(requireRole('user', 'agent', 'master'));
players.use(async (_req, _res, next) => {
  if (await boogyiEnabled(db)) return next();
  next(notFound());
});

const payoutBody = {
  suit_or_pair_times: z.number().int().min(1).max(20).optional(),
  suited_five_times: z.number().int().min(1).max(20).optional(),
  bu_lay_times: z.number().int().min(1).max(20).optional(),
  boogyi_times: z.number().int().min(1).max(20).optional(),
};

const payoutOf = (body) => {
  const rates = {};
  for (const key of Object.keys(payoutBody)) if (body[key] !== undefined) rates[key] = body[key];
  return Object.keys(rates).length ? rates : undefined;
};

players.get('/features', async (_req, res) => {
  const settings = await boogyiSettings(db);
  res.json({
    enabled: true,
    terms: await boogyiRoomTerms(db),
    rent: await privateRoomRentTerms(db, 'boogyi'),
    payout_rates: boogyiPayoutRates(settings),
  });
});

players.get('/rooms', async (req, res) => res.json(await boogyiLobby(db, req.user.id)));

players.post('/rooms', async (req, res) => {
  const body = z.object({
    name: z.string().trim().min(1).max(60).optional(),
    seats: z.number().int().min(2).max(6).optional(),
    bet_min: z.number().int().min(0).optional(),
    bet_max: z.number().int().min(0).optional(),
    rent_hours: z.number().int().min(1).max(24).optional(),
    rent_price: z.number().int().min(0).safe().optional(),
    ...payoutBody,
  }).strict().parse(req.body);
  const terms = await boogyiRoomTerms(db);
  res.status(201).json(await withTransaction(async (tx) => {
    const room = await createBoogyiRoom(tx, {
      userId: req.user.id, name: body.name,
      seats: body.seats ?? terms.seats,
      betMin: body.bet_min ?? terms.bet_min,
      betMax: body.bet_max ?? terms.bet_max,
      payoutRates: payoutOf(body),
    });
    await startPrivateRoomRent(tx, {
      game: 'boogyi', roomId: room.id, userId: req.user.id,
      hours: body.rent_hours ?? 1, expectedPrice: body.rent_price ?? 0,
    });
    return room;
  }));
});

// Owner edits bets/လျော်ငွေ အဆ between games; next deal snapshots the new rates.
players.patch('/rooms/:roomId', async (req, res) => {
  const roomId = idSchema.parse(req.params.roomId);
  const body = z.object({ ...roomBody, ...payoutBody }).strict().parse(req.body);
  res.json(await withTransaction((tx) => updatePrivateBoogyiRoom(tx, roomId, req.user.id, {
    name: body.name, seats: body.seats, betMin: body.bet_min, betMax: body.bet_max,
    payoutRates: payoutOf(body),
  })));
});

players.post('/rooms/:roomId/join', async (req, res) =>
  res.json(await withTransaction((tx) => joinBoogyiRoom(tx, idSchema.parse(req.params.roomId), req.user.id))));

players.post('/rooms/:roomId/leave', async (req, res) =>
  res.json(await withTransaction((tx) => leaveBoogyiRoom(tx, idSchema.parse(req.params.roomId), req.user.id))));

players.post('/rooms/:roomId/close', async (req, res) =>
  res.json(await withTransaction((tx) => closeBoogyiRoom(tx, idSchema.parse(req.params.roomId), { userId: req.user.id }))));

players.get('/rooms/:roomId/table', async (req, res) => {
  const roomId = idSchema.parse(req.params.roomId);
  const seated = await one(db, `SELECT m.user_id FROM boogyi_room_members m JOIN boogyi_rooms r ON r.id = m.room_id
    WHERE m.room_id = ? AND m.user_id = ? AND r.status = 'open'`, [roomId, req.user.id]);
  const room = await boogyiRoom(db, roomId);
  if (!room || room.status !== 'open') throw notFound('Room not found');
  // Foreground table polling renews presence (Shan-style) so a temporary WS drop cannot ghost-kick.
  if (seated) await renewBoogyiPresence(db, roomId, req.user.id).catch(() => null);
  if (room.playing) {
    await withTransaction((tx) => advanceBoogyiGame(tx, room.game_id)).catch(() => null);
  }
  const members = await all(db, `SELECT u.id, u.username, u.name, u.name_mm FROM boogyi_room_members m
    JOIN users u ON u.id = m.user_id WHERE m.room_id = ? ORDER BY m.joined_at, u.id`, [roomId]);
  const balances = new Map();
  for (const member of members) balances.set(member.id, await gamePointBalance(db, member.id));
  const gameRow = room.game_id
    ? await one(db, `SELECT id, room_id, status, bet_min, bet_max, banker_user_id, private_state,
        phase_deadline_ms, showdown_until_ms FROM boogyi_games WHERE id = ?`, [room.game_id])
    : null;
  const last = await one(db, `SELECT id FROM boogyi_games WHERE room_id = ? AND status IN ('showdown','settled')
    ORDER BY id DESC LIMIT 1`, [roomId]);
  const gameSeats = gameRow
    ? await all(db, 'SELECT * FROM boogyi_game_seats WHERE game_id = ?', [gameRow.id])
    : [];
  res.json({
    room,
    joined: Boolean(seated),
    members: members.map((member) => ({ ...member, points: balances.get(member.id) ?? 0 })),
    game: gameRow ? publicBoogyiGame(gameRow, JSON.parse(gameRow.private_state), gameSeats, req.user.id) : null,
    last_result: last ? await boogyiGameResult(db, last.id) : null,
    my_points: await gamePointBalance(db, req.user.id),
  });
});

players.post('/rooms/:roomId/start', async (req, res) => {
  const roomId = idSchema.parse(req.params.roomId);
  const started = await withTransaction((tx) => startBoogyiGame(tx, { roomId, userId: req.user.id }));
  await withTransaction((tx) => advanceBoogyiGame(tx, started.game.id)).catch(() => null);
  res.status(201).json(await withTransaction((tx) => getPublicBoogyiGame(tx, started.game.id, req.user.id)));
});

players.post('/games/:gameId/banker', async (req, res) => {
  const gameId = idSchema.parse(req.params.gameId);
  const { want } = z.object({ want: z.boolean() }).strict().parse(req.body);
  res.json(await withTransaction((tx) => setBoogyiBankerWant(tx, { gameId, userId: req.user.id, want })));
});

players.post('/games/:gameId/bet', async (req, res) => {
  const gameId = idSchema.parse(req.params.gameId);
  const { bet } = z.object({ bet: z.number().int().min(0) }).strict().parse(req.body);
  res.json(await withTransaction((tx) => placeBoogyiBet(tx, { gameId, userId: req.user.id, bet })));
});

players.post('/games/:gameId/arrange', async (req, res) => {
  const gameId = idSchema.parse(req.params.gameId);
  const body = z.object({
    top: z.array(cardSchema).length(2),
    bottom: z.array(cardSchema).length(3),
    submit: z.boolean().optional(),
  }).strict().parse(req.body);
  res.json(await withTransaction((tx) => arrangeBoogyi(tx, {
    gameId, userId: req.user.id, top: body.top, bottom: body.bottom, submit: body.submit ?? false,
  })));
});

players.get('/games/:gameId/result', async (req, res) => {
  res.json(await boogyiGameResult(db, idSchema.parse(req.params.gameId)));
});

players.post('/games/:gameId/result/close', async (req, res) => {
  const gameId = idSchema.parse(req.params.gameId);
  const body = z.object({ start_next: z.boolean().optional() }).strict().parse(req.body ?? {});
  const closed = await withTransaction((tx) => closeBoogyiResult(tx, {
    gameId, userId: req.user.id, startNext: body.start_next === true,
  }));
  if (closed.started && closed.game) {
    res.json({
      ...closed,
      game: await withTransaction((tx) => getPublicBoogyiGame(tx, closed.game.id, req.user.id)),
    });
    return;
  }
  res.json(closed);
});

router.use('/boogyi', players);
