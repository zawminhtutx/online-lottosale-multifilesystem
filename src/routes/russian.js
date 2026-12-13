import { Router } from 'express';
import { privateRoomRentTerms, startPrivateRoomRent } from '../services/private-room-rent.js';
import { z } from 'zod';
import { all, db, one, withTransaction } from '../db.js';
import { requireRole } from '../auth.js';
import { notFound } from '../errors.js';
import { gamePointBalance, gamePointBalances } from '../services/game-points.js';
import { RANK_ORDER, SUIT_ORDER } from '../services/russian-cards.js';
import { russianEnabled, russianRoomTerms, russianSettings, saveRussianSettings } from '../services/russian-settings.js';
import {
  closeRussianRoom, createRussianRoom, joinRussianRoom, leaveRussianRoom, openRussianRooms, russianLobby,
  russianRoom, updatePrivateRussianRoom, updateRussianRoom,
} from '../services/russian-rooms.js';
import { renewRussianPresence } from '../services/russian-presence.js';
import {
  advanceRussianGame, arrangeRussianSeat, closeRussianResult, publicRussianGame, russianGameResult, russianGameRow,
  russianGameSeats, startRussianGame, suggestRussianArrangement,
} from '../services/russian-game.js';

// ရာရှင် over the wire. The players' half needs the game switched on; the admin's half arranges it
// either way, so that the tables are ready before the doors open — the same split as both other
// games (routes/big2.js).
//
// There is no money in this game yet: nothing here charges, holds or pays anything
// (docs/russian-plan.md).
export const router = Router();

const idSchema = z.coerce.number().int().positive();
const cardSchema = z.object({
  rank: z.enum(RANK_ORDER),
  suit: z.enum(SUIT_ORDER),
}).strict();
// A draft may be part-finished — that is how a player's work is saved as they go — so the tiers are
// bounded here and checked against the player's own hand by the service (services/russian-game.js).
const draftSchema = z.object({
  top: z.array(cardSchema).max(3).optional(),
  middle: z.array(cardSchema).max(5).optional(),
  bottom: z.array(cardSchema).max(5).optional(),
}).strict();

// ---------------------------------------------------------------- the admin's half

router.get('/russian/settings', requireRole('admin'), async (_req, res) => res.json(await russianSettings(db)));

router.put('/russian/settings', requireRole('admin'), async (req, res) => {
  const patch = z.object({
    enabled: z.boolean().optional(),
    seats: z.number().int().optional(),
    arrange_seconds: z.number().int().optional(),
    showdown_seconds: z.number().int().optional(),
    wheel: z.enum(['low', 'second_highest']).optional(),
    // What the house's own tables are played for, and the ceilings a players' table must stay
    // inside (services/russian-settings.js).
    top_rate: z.number().int().optional(),
    middle_rate: z.number().int().optional(),
    bottom_rate: z.number().int().optional(),
    top_trips_times: z.number().int().optional(),
    quads_times: z.number().int().optional(),
    straight_flush_times: z.number().int().optional(),
    fee_percent: z.number().int().optional(),
    rate_max: z.number().int().optional(),
    times_max: z.number().int().optional(),
  }).strict().parse(req.body);
  res.json(await withTransaction((tx) => saveRussianSettings(tx, patch)));
});

router.get('/russian/rooms-admin', requireRole('admin'), async (_req, res) => res.json(await openRussianRooms(db)));

// What a table is played for. The service holds a players' own table to the admin's ceilings and
// lets the admin's own tables be whatever the admin says (services/russian-settings.js).
const stakeBody = {
  top_rate: z.number().int().min(0).optional(),
  middle_rate: z.number().int().min(0).optional(),
  bottom_rate: z.number().int().min(0).optional(),
  top_trips_times: z.number().int().min(1).optional(),
  quads_times: z.number().int().min(1).optional(),
  straight_flush_times: z.number().int().min(1).optional(),
};

const stakesOf = (body) => {
  const stakes = {};
  for (const key of Object.keys(stakeBody)) if (body[key] !== undefined) stakes[key] = body[key];
  return Object.keys(stakes).length ? stakes : undefined;
};

const roomBody = {
  name: z.string().trim().max(60).optional(),
  seats: z.number().int().min(2).max(4).optional(),
  arrange_seconds: z.number().int().min(30).max(300).optional(),
  ...stakeBody,
};

router.post('/russian/rooms-admin', requireRole('admin'), async (req, res) => {
  const body = z.object(roomBody).strict().parse(req.body);
  res.status(201).json(await withTransaction((tx) => createRussianRoom(tx, {
    userId: req.user.id, kind: 'public', name: body.name,
    seats: body.seats, arrangeSeconds: body.arrange_seconds, stakes: stakesOf(body),
  })));
});

router.patch('/russian/rooms-admin/:roomId', requireRole('admin'), async (req, res) => {
  const roomId = idSchema.parse(req.params.roomId);
  const body = z.object(roomBody).strict().parse(req.body);
  res.json(await withTransaction((tx) => updateRussianRoom(tx, roomId, {
    name: body.name, seats: body.seats, arrangeSeconds: body.arrange_seconds,
    stakes: stakesOf(body),
  })));
});

router.post('/russian/rooms-admin/:roomId/close', requireRole('admin'), async (req, res) => {
  const roomId = idSchema.parse(req.params.roomId);
  res.json(await withTransaction((tx) => closeRussianRoom(tx, roomId, { admin: true })));
});

// ---------------------------------------------------------------- the players' half

const players = Router();
players.use(requireRole('user', 'agent', 'master'));
players.use(async (_req, _res, next) => {
  if (await russianEnabled(db)) return next();
  next(notFound());
});

// What the game is, before any table is opened: whether it is on, and what a table may be played
// for. The app asks for this before it shows the form for a new table.
players.get('/features', async (_req, res) => res.json({ enabled: true, terms: await russianRoomTerms(db), rent: await privateRoomRentTerms(db, 'russian') }));

players.get('/rooms', async (req, res) => res.json(await russianLobby(db, req.user.id)));

// A player opening a table of their own says what it is played for, and everybody who sits down
// there settles by those figures. The admin's own figures are the house's tables' and have nothing
// to say here beyond the ceilings (services/russian-settings.js).
players.post('/rooms', async (req, res) => {
  const body = z.object({
    name: z.string().trim().min(1).max(60).optional(),
    seats: z.number().int().min(2).max(4).optional(),
    arrange_seconds: z.number().int().min(30).max(300).optional(),
    rent_hours: z.number().int().min(1).max(24).optional(),
    rent_price: z.number().int().min(0).safe().optional(),
    ...stakeBody,
  }).strict().parse(req.body);
  res.status(201).json(await withTransaction(async (tx) => { const room = await createRussianRoom(tx, {
    userId: req.user.id, name: body.name, seats: body.seats,
    arrangeSeconds: body.arrange_seconds, stakes: stakesOf(body),
  });
    await startPrivateRoomRent(tx, { game: 'russian', roomId: room.id, userId: req.user.id, hours: body.rent_hours ?? 1, expectedPrice: body.rent_price ?? 0 });
    return room;
  }));
});

// Owner edits rates/times between games; next deal uses the new figures.
players.patch('/rooms/:roomId', async (req, res) => {
  const roomId = idSchema.parse(req.params.roomId);
  const body = z.object(roomBody).strict().parse(req.body);
  res.json(await withTransaction((tx) => updatePrivateRussianRoom(tx, roomId, req.user.id, {
    name: body.name, seats: body.seats, arrangeSeconds: body.arrange_seconds, stakes: stakesOf(body),
  })));
});

players.post('/rooms/:roomId/join', async (req, res) =>
  res.json(await withTransaction((tx) => joinRussianRoom(tx, idSchema.parse(req.params.roomId), req.user.id))));

players.post('/rooms/:roomId/leave', async (req, res) =>
  res.json(await withTransaction((tx) => leaveRussianRoom(tx, idSchema.parse(req.params.roomId), req.user.id))));

players.post('/rooms/:roomId/close', async (req, res) =>
  res.json(await withTransaction((tx) => closeRussianRoom(tx, idSchema.parse(req.params.roomId), { userId: req.user.id }))));

// The table: who is sitting at it, and the game in it if there is one. Every player's own view, so
// each is shown their own thirteen cards and of the others only whether they have finished — until
// the lock, after which every hand is face up.
//
// Reading the table is also what moves it on: a table whose seats have all finished locks here, one
// whose window has run out locks here. A participant closes the result after the display period.
players.get('/rooms/:roomId/table', async (req, res) => {
  const roomId = idSchema.parse(req.params.roomId);
  const seated = await one(db, `SELECT m.user_id FROM russian_room_members m JOIN russian_rooms r ON r.id = m.room_id
    WHERE m.room_id = ? AND m.user_id = ? AND r.status = 'open'`, [roomId, req.user.id]);
  let room = await russianRoom(db, roomId);
  if (!room || room.status !== 'open') throw notFound('Room not found');
  // Foreground table polling renews presence so a temporary WS drop cannot ghost-kick.
  if (seated) await renewRussianPresence(db, roomId, req.user.id).catch(() => null);
  if (room.playing) {
    await withTransaction((tx) => advanceRussianGame(tx, room.game_id)).catch(() => null);
    room = await russianRoom(db, roomId);
  }

  const members = await all(db, `SELECT u.id, u.username, u.name, u.name_mm FROM russian_room_members m
    JOIN users u ON u.id = m.user_id WHERE m.room_id = ? ORDER BY m.joined_at, u.id`, [roomId]);
  const balances = await gamePointBalances(db, members.map((member) => member.id));
  const memberPoints = members.map((member) => ({ ...member, points: balances.get(member.id) ?? 0 }));
  const game = room.game_id ? await russianGameRow(db, room.game_id) : null;
  const last = await one(db, `SELECT id FROM russian_games WHERE room_id = ? AND status = 'settled'
    AND COALESCE(json_extract(private_state, '$.cancelled'), 0) = 0
    ORDER BY id DESC LIMIT 1`, [roomId]);
  res.json({
    room,
    joined: Boolean(seated),
    members: memberPoints,
    my_points: await gamePointBalance(db, req.user.id),
    game: game
      ? publicRussianGame(game, JSON.parse(game.private_state), await russianGameSeats(db, game.id), req.user.id)
      : null,
    last_result: last ? await russianGameResult(db, Number(last.id)) : null,
  });
});

players.post('/rooms/:roomId/start', async (req, res) => {
  const roomId = idSchema.parse(req.params.roomId);
  const started = await withTransaction((tx) => startRussianGame(tx, { roomId, userId: req.user.id }));
  const game = await russianGameRow(db, started.id);
  res.status(201).json(publicRussianGame(game, JSON.parse(game.private_state), await russianGameSeats(db, game.id), req.user.id));
});

// Saving what a seat has arranged. The draft may be part-finished; `submit` says it is final, and a
// final one may still be replaced right up to the lock. A foul comes back as a verdict, not an
// error (services/russian-game.js).
players.post('/games/:gameId/arrange', async (req, res) => {
  const gameId = idSchema.parse(req.params.gameId);
  const body = draftSchema.extend({ submit: z.boolean().optional() }).strict().parse(req.body);
  const { submit = false, ...draft } = body;
  res.json(await withTransaction((tx) => arrangeRussianSeat(tx, { gameId, userId: req.user.id, draft, submit })));
});

// ဖဲစီပေး: the house's own answer for this hand, offered for the player to take or leave. It
// arranges nothing — the player still has to submit it.
players.get('/games/:gameId/suggest', async (req, res) => {
  const gameId = idSchema.parse(req.params.gameId);
  res.json(await withTransaction((tx) => suggestRussianArrangement(tx, { gameId, userId: req.user.id })));
});

players.get('/games/:gameId/result', async (req, res) => {
  const result = await russianGameResult(db, idSchema.parse(req.params.gameId));
  if (!result) throw notFound('Game not found');
  res.json(result);
});

players.post('/games/:gameId/result/close', async (req, res) => {
  const gameId = idSchema.parse(req.params.gameId);
  const { start_next: startNext } = z.object({ start_next: z.boolean().optional() }).parse(req.body ?? {});
  const closed = await withTransaction((tx) => closeRussianResult(tx, { gameId, userId: req.user.id }));
  if (!closed.closed) return res.json({ closed: false, started: false });
  // Starting another paid game must always be an explicit action, never a close default.
  if (startNext !== true) return res.json({ closed: true, started: false });
  try {
    const next = await withTransaction((tx) => startRussianGame(tx, { roomId: closed.roomId, userId: req.user.id, automatic: true }));
    res.json({ closed: true, started: true, game_id: next.id });
  } catch (error) {
    res.json({ closed: true, started: false, message: error.message });
  }
});

router.use('/russian', players);
