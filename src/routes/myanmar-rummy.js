import { Router } from 'express';
import { privateRoomRentTerms, startPrivateRoomRent } from '../services/private-room-rent.js';
import { z } from 'zod';
import { requireRole } from '../auth.js';
import { all, db, one, withTransaction } from '../db.js';
import { badRequest, forbidden, notFound } from '../errors.js';
import { broadcast } from '../live.js';
import { gamePointBalance, gamePointBalances } from '../services/game-points.js';
import { applyRummyAction, suggestRummyAction, suggestRummyHandOrder } from '../games/myanmar-rummy/actions.js';
import { advanceRummyBots } from '../games/myanmar-rummy/bot-runner.js';
import { rummyBotIds } from '../games/myanmar-rummy/bot-accounts.js';
import { viewRummyRound } from '../games/myanmar-rummy/engine.js';
import {
  createRummyRoom, joinRummyRoom, leaveRummyRoom, settingsSchema, updatePrivateRummyRoom,
} from '../games/myanmar-rummy/rooms.js';
import { restartRummyAfterWrongShow } from '../games/myanmar-rummy/restart-round.js';
import { readRummySettings, saveRummySettings } from '../games/myanmar-rummy/settings.js';
import { startRummyRoundWithHolds } from '../games/myanmar-rummy/start-round.js';
import { readRummyRound } from '../games/myanmar-rummy/store.js';
import { renewRummyPresence, renewRummyRoomPresence, requireRummyPresenceCurrent } from '../games/myanmar-rummy/presence.js';

// Same idea as Big 2: after a human move (or on a poll that finds a bot to move), consecutive bot
// seats play immediately so the table never sits idle waiting for the recovery timer.
async function playRummyBots(roundId) {
  try {
    return await withTransaction((tx) => advanceRummyBots(tx, roundId));
  } catch (error) {
    console.error('Rummy bot turn failed:', error);
    return false;
  }
}

export const router = Router();
const id = z.coerce.number().int().positive().safe();
const roomInput = z.object({ name: z.string().trim().min(1).max(60), seats: z.number().int().min(3).max(6), settings: settingsSchema }).strict();
const cardId = z.string().min(1).max(40);
const actionInput = z.object({ revision: z.number().int().nonnegative().safe(), action: z.discriminatedUnion('type', [
  z.object({ type: z.literal('draw'), source: z.enum(['stock', 'discard']), discardId: cardId.optional() }).strict(),
  z.object({ type: z.literal('discard'), cardId }).strict(),
  z.object({ type: z.literal('discard_pair'), cardIds: z.array(cardId).length(2) }).strict(),
  z.object({ type: z.literal('declare'), discardId: cardId, groups: z.array(z.array(cardId).max(13)).max(13) }).strict(),
]) }).strict();
const notify = (roomId) => broadcast('myanmar_rummy', { room_id: roomId });

router.get('/myanmar-rummy/settings', requireRole('admin'), async (_req, res) => res.json(await readRummySettings(db)));
router.put('/myanmar-rummy/settings', requireRole('admin'), async (req, res) =>
  res.json(await withTransaction((tx) => saveRummySettings(tx, req.body))));
router.get('/myanmar-rummy/rooms-admin', requireRole('admin'), async (_req, res) => {
  const rooms = await all(db, `SELECT r.id,r.name,r.kind,r.seats,r.owner_id,r.settings_json,r.created_at,
    COUNT(m.user_id) AS player_count, EXISTS(SELECT 1 FROM myanmar_rummy_rounds g WHERE g.room_id=r.id
      AND g.phase IN ('turn_draw','turn_discard','scoring_pending','needs_resolution')) AS playing
    FROM myanmar_rummy_rooms r LEFT JOIN myanmar_rummy_members m ON m.room_id=r.id
    WHERE r.status='open' GROUP BY r.id ORDER BY r.id DESC`);
  res.json(rooms.map(({ settings_json, ...room }) => ({ ...room, settings: JSON.parse(settings_json) })));
});
router.post('/myanmar-rummy/rooms-admin/:roomId/close', requireRole('admin'), async (req, res) => {
  const roomId = id.parse(req.params.roomId);
  await withTransaction(async (tx) => {
    if (!await one(tx, "SELECT id FROM myanmar_rummy_rooms WHERE id=? AND status='open'", [roomId])) throw notFound();
    if (await one(tx, `SELECT id FROM myanmar_rummy_rounds WHERE room_id=?
      AND phase IN ('turn_draw','turn_discard','scoring_pending','needs_resolution')`, [roomId])) {
      throw badRequest('ပွဲမပြီးမီ စားပွဲပိတ်၍ မရပါ');
    }
    await tx.execute({ sql: "UPDATE myanmar_rummy_rooms SET status='closed' WHERE id=?", args: [roomId] });
    await tx.execute({ sql: 'DELETE FROM myanmar_rummy_members WHERE room_id=?', args: [roomId] });
  });
  notify(roomId); res.json({ closed: true });
});
router.post('/myanmar-rummy/rooms-admin', requireRole('admin'), async (req, res) => {
  const body = roomInput.parse(req.body);
  const created = await withTransaction(async (tx) => createRummyRoom(tx, { actor: req.user,
    room: { ...body, kind: 'public' }, adminPolicy: (await readRummySettings(tx)).policy }));
  notify(created.id);
  res.status(201).json(created);
});

const players = Router();
players.use(requireRole('user', 'agent', 'master'));
players.use(async (_req, _res, next) => {
  const settings = await readRummySettings(db);
  if (!settings.enabled) return next(notFound());
  next();
});
players.get('/features', async (_req, res) => res.json({ enabled: true, indicator_cards: true, policy: (await readRummySettings(db)).policy, rent: await privateRoomRentTerms(db, 'rummy') }));
players.get('/rooms', async (req, res) => {
  const rooms = await all(db, `SELECT r.id,r.name,r.kind,r.seats,r.owner_id,r.settings_json,
    COUNT(CASE WHEN m.user_id NOT IN (SELECT CAST(value AS INTEGER) FROM settings WHERE key GLOB 'rummy_bot_[0-9]*') THEN m.user_id END) AS player_count,
    COUNT(CASE WHEN m.user_id IN (SELECT CAST(value AS INTEGER) FROM settings WHERE key GLOB 'rummy_bot_[0-9]*') THEN m.user_id END) AS bot_count,
    MAX(CASE WHEN m.user_id=? THEN 1 ELSE 0 END) AS joined
    FROM myanmar_rummy_rooms r LEFT JOIN myanmar_rummy_members m ON m.room_id=r.id
    WHERE r.status='open' GROUP BY r.id ORDER BY r.id DESC`, [req.user.id]);
  res.json(rooms.map(({ settings_json, ...room }) => ({ ...room, settings: JSON.parse(settings_json), joined: Boolean(room.joined) })));
});
players.post('/rooms', async (req, res) => {
  const { rent_hours, rent_price, ...body } = roomInput.extend({ rent_hours: z.number().int().min(1).max(24).optional(),
    rent_price: z.number().int().min(0).safe().optional() }).parse(req.body);
  const room = await withTransaction(async (tx) => {
    const created = await createRummyRoom(tx, { actor: req.user,
      room: { ...body, kind: 'private' }, adminPolicy: (await readRummySettings(tx)).policy });
    await startPrivateRoomRent(tx, { game: 'rummy', roomId: created.id, userId: req.user.id, hours: rent_hours ?? 1, expectedPrice: rent_price ?? 0 });
    return created;
  });
  notify(room.id); res.status(201).json(room);
});
// Owner edits rules/stakes between settled games; next round uses the new settings.
players.patch('/rooms/:roomId', async (req, res) => {
  const roomId = id.parse(req.params.roomId);
  const body = z.object({
    name: z.string().trim().min(1).max(60).optional(),
    seats: z.number().int().min(3).max(6).optional(),
    settings: settingsSchema.partial().optional(),
  }).strict().parse(req.body);
  const room = await withTransaction(async (tx) => updatePrivateRummyRoom(tx, {
    roomId, userId: req.user.id, name: body.name, seats: body.seats, settings: body.settings,
    adminPolicy: (await readRummySettings(tx)).policy,
  }));
  notify(roomId); res.json(room);
});
players.post('/rooms/:roomId/join', async (req, res) => {
  const roomId = id.parse(req.params.roomId);
  const result = await withTransaction((tx) => joinRummyRoom(tx, { roomId, userId: req.user.id }));
  notify(roomId); res.json(result);
});
players.post('/rooms/:roomId/leave', async (req, res) => {
  const roomId = id.parse(req.params.roomId);
  const result = await withTransaction((tx) => leaveRummyRoom(tx, { roomId, userId: req.user.id }));
  notify(roomId); res.json(result);
});
players.post('/rooms/:roomId/presence', async (req, res) => {
  const roomId = id.parse(req.params.roomId);
  await withTransaction(async (tx) => {
    if (!await one(tx, 'SELECT 1 FROM myanmar_rummy_members WHERE room_id=? AND user_id=?', [roomId, req.user.id])) throw forbidden();
    await renewRummyRoomPresence(tx, roomId, req.user.id);
    const row = await one(tx, `SELECT id FROM myanmar_rummy_rounds WHERE room_id=?
      AND phase IN ('turn_draw','turn_discard') ORDER BY id DESC LIMIT 1`, [roomId]);
    if (row) await renewRummyPresence(tx, Number(row.id), req.user.id);
  });
  res.json({ ok: true });
});
players.get('/rooms/:roomId/table', async (req, res) => {
  const roomId = id.parse(req.params.roomId);
  const room = await one(db, "SELECT id,name,kind,seats,owner_id,settings_json FROM myanmar_rummy_rooms WHERE id=? AND status='open'", [roomId]);
  if (!room) throw notFound();
  if (!await one(db, 'SELECT 1 FROM myanmar_rummy_members WHERE room_id=? AND user_id=?', [roomId, req.user.id])) throw forbidden();
  await renewRummyRoomPresence(db, roomId, req.user.id).catch(() => null);
  const members = await all(db, `SELECT u.id,u.name,u.name_mm,u.username,
    EXISTS(SELECT 1 FROM settings WHERE key GLOB 'rummy_bot_[0-9]*' AND CAST(value AS INTEGER)=u.id) AS bot FROM myanmar_rummy_members m
    JOIN users u ON u.id=m.user_id WHERE m.room_id=? ORDER BY m.joined_at,m.user_id`, [roomId]);
  const balances = await gamePointBalances(db, members.map((member) => member.id));
  const memberPoints = members.map((member) => ({ ...member, points: balances.get(member.id) ?? 0 }));
  const row = await one(db, 'SELECT id FROM myanmar_rummy_rounds WHERE room_id=? ORDER BY id DESC LIMIT 1', [roomId]);
  let round = row ? await readRummyRound(db, Number(row.id)) : null;
  if (round && ['turn_draw', 'turn_discard'].includes(round.state.phase) && round.state.players.includes(req.user.id)) {
    await withTransaction((tx) => renewRummyPresence(tx, round.id, req.user.id));
  }
  if (round && ['turn_draw', 'turn_discard'].includes(round.state.phase)) {
    const bots = await rummyBotIds(db, roomId);
    if (bots.includes(round.state.turnUserId) && await playRummyBots(round.id)) {
      notify(roomId);
      round = await readRummyRound(db, round.id);
    }
  }
  const game = round && round.state.players.includes(req.user.id)
    ? { id: round.id, ...viewRummyRound(round.state, req.user.id), settlement: round.state.settlement ?? null } : null;
  const lastSettled = await one(db, `SELECT id FROM myanmar_rummy_rounds
    WHERE room_id=? AND phase='settled' ORDER BY id DESC LIMIT 1`, [roomId]);
  const resultRound = lastSettled ? await readRummyRound(db, Number(lastSettled.id)) : null;
  const resultPlayers = resultRound?.state.players.includes(req.user.id)
    ? await all(db, 'SELECT id, username FROM users WHERE id IN (SELECT value FROM json_each(?))', [JSON.stringify(resultRound.state.players)]) : [];
  const lastResult = resultRound?.state.players.includes(req.user.id)
    ? { id: resultRound.id, ...resultRound.state.settlement, players: resultPlayers } : null;
  const { settings_json, ...rest } = room;
  res.json({
    room: { ...rest, settings: JSON.parse(settings_json) },
    members: memberPoints,
    my_points: await gamePointBalance(db, req.user.id),
    game,
    lastResult,
  });
});
players.post('/rooms/:roomId/start', async (req, res) => {
  const roomId = id.parse(req.params.roomId);
  const round = await withTransaction(async (tx) => startRummyRoundWithHolds(tx, { roomId, userId: req.user.id,
    adminPolicy: (await readRummySettings(tx)).policy }));
  await playRummyBots(round.roundId);
  const latest = await readRummyRound(db, round.roundId);
  notify(roomId); res.status(201).json({ id: latest.id, ...viewRummyRound(latest.state, req.user.id), settlement: latest.state.settlement ?? null });
});
players.post('/rounds/:roundId/actions', async (req, res) => {
  const roundId = id.parse(req.params.roundId);
  const body = actionInput.parse(req.body);
  let result;
  try { result = await withTransaction(async (tx) => {
    await renewRummyPresence(tx, roundId, req.user.id);
    await requireRummyPresenceCurrent(tx, roundId);
    return applyRummyAction(tx, { roundId, userId: req.user.id, ...body });
  }); }
  catch (error) {
    if (['stale_revision','invalid_turn','turn_expired','invalid_source','discard_empty','discard_not_available','card_not_owned','cannot_return_drawn_discard','cannot_return_eaten_card','cannot_feed_below','invalid_discard_pair','malformed_declaration','no_legal_discard','rummy_round_state_mismatch'].includes(error.message)) throw badRequest(error.message);
    throw error;
  }
  if (!result.restartRequired && result.view?.phase !== 'settled') await playRummyBots(roundId);
  const round = await readRummyRound(db, roundId);
  // Hand the client the board after bots have already answered, so the next human turn is ready.
  if (round.state.players.includes(req.user.id)) {
    result = {
      ...result,
      view: viewRummyRound(round.state, req.user.id),
      settlement: round.state.settlement ?? result.settlement ?? null,
    };
  }
  let restartPending = false;
  if (result.restartRequired || round.state.settlement?.kind === 'wrong_show') {
    try { await withTransaction(async (tx) => restartRummyAfterWrongShow(tx, { previousRoundId: roundId, adminPolicy: (await readRummySettings(tx)).policy })); }
    catch (error) { restartPending = true; console.error('Rummy restart pending', error); }
  }
  notify(round.roomId); res.json({ ...result, restartPending });
});
players.post('/rounds/:roundId/suggest', async (req, res) => {
  const roundId = id.parse(req.params.roundId);
  try { res.json(await suggestRummyAction(db, { roundId, userId: req.user.id })); }
  catch (error) { if (error.message === 'invalid_turn') throw badRequest(error.message); throw error; }
});
players.post('/rounds/:roundId/auto-arrange', async (req, res) => {
  const roundId = id.parse(req.params.roundId);
  try { res.json(await suggestRummyHandOrder(db, { roundId, userId: req.user.id })); }
  catch (error) { if (error.message === 'invalid_turn') throw badRequest(error.message); throw error; }
});
router.use('/myanmar-rummy', players);
