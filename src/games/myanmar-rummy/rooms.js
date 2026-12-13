import { z } from 'zod';
import { all, one } from '../../db.js';
import { badRequest, forbidden, notFound } from '../../errors.js';
import { validateLoneCardRate, validateLoneCardSelection } from './lone-cards.js';
import {
  RUMMY_DISCONNECT_GRACE_MS, RUMMY_ROOM_PRESENCE_TTL_MS,
  clearRummyRoomPresence, hasRummyRoomPresence, renewRummyRoomPresence,
} from './presence.js';
import { fillRummyBotSeats, rummyBotIds } from './bot-accounts.js';

// Authenticated routes in src/routes/myanmar-rummy.js call these inside a write transaction.
// Room creators never supply admin policy; the server loads it.
const integer = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const face = z.object({ rank: z.string(), suit: z.string() }).strict();
export const settingsSchema = z.object({
  gameFee: integer, loneRate: integer,
  loneCards: z.object({ faces: z.array(face).max(52), includeJokers: z.boolean() }).strict(),
  // Accepted for compatibility with locally created prototype rooms; ignored by the game.
  turnSeconds: z.number().int().min(5).max(300).optional(),
  requirePure: z.boolean(), allowAllJokers: z.boolean(),
  maxJokersPerMeld: z.number().int().min(0).max(4), allowDiscardDrawn: z.boolean(),
  // Public-table options: second pure sequence; drop a wrong show and keep playing.
  minPureRuns: z.number().int().min(1).max(2).optional(),
  wrongShowContinues: z.boolean().optional(),
}).strict();
export const policySchema = z.object({
  maxGameFee: integer, maxLoneRate: integer,
  loneCards: z.object({ allowedFaces: z.array(face).max(52), allowJokers: z.boolean() }).strict(),
}).strict();

export function validateRummyRoomSettings(settings, adminPolicy) {
  const data = settingsSchema.parse(settings);
  const policy = policySchema.parse(adminPolicy);
  if (data.gameFee > policy.maxGameFee) throw badRequest('ဂိမ်းကြေး သတ်မှတ်ချက်ထက် များနေပါသည်');
  validateLoneCardRate(data.loneRate, { maxPoints: policy.maxLoneRate });
  validateLoneCardSelection(data.loneCards, policy.loneCards);
  // Pure sequence is mandatory for every paid/local room; clients cannot turn it off.
  return {
    ...data,
    requirePure: true,
    minPureRuns: data.minPureRuns ?? 1,
    wrongShowContinues: data.wrongShowContinues ?? true,
  };
}

const roomSchema = z.object({
  name: z.string().trim().min(1).max(60), kind: z.enum(['private', 'public']),
  seats: z.number().int().min(3).max(6), settings: settingsSchema,
}).strict();

export async function createRummyRoom(tx, { actor, room, adminPolicy }) {
  if (!actor || !Number.isSafeInteger(actor.id) || actor.id <= 0) throw forbidden('Authentication required');
  const data = roomSchema.parse(room);
  if (data.kind === 'public' && actor.role !== 'admin') throw forbidden('Admin only');
  if (data.kind === 'private' && !['user', 'agent', 'master'].includes(actor.role)) throw forbidden('Player only');
  const settings = validateRummyRoomSettings(data.settings, adminPolicy);
  if (data.kind === 'private' && await one(tx, `SELECT m.room_id FROM myanmar_rummy_members m
    JOIN myanmar_rummy_rooms r ON r.id = m.room_id WHERE m.user_id = ? AND r.status = 'open'`, [actor.id])) {
    throw badRequest('အခြားပိုကာစားပွဲတွင် ထိုင်ထားပြီးဖြစ်သည်');
  }
  const created = await one(tx, `INSERT INTO myanmar_rummy_rooms(owner_id, kind, name, seats, settings_json)
    VALUES (?, ?, ?, ?, ?) RETURNING id, owner_id, kind, name, seats, status`,
  [actor.id, data.kind, data.name, data.kind === 'public' ? Math.max(4, data.seats) : data.seats, JSON.stringify(settings)]);
  if (data.kind === 'private') await tx.execute({ sql: 'INSERT INTO myanmar_rummy_members(room_id,user_id) VALUES (?,?)', args: [created.id, actor.id] });
  return { ...created, settings };
}

/** Private-room owner edits rules/stakes between settled games (not mid-round). */
export async function updatePrivateRummyRoom(tx, { roomId, userId, settings, seats, name, adminPolicy }) {
  const room = await one(tx, `SELECT id, seats, settings_json FROM myanmar_rummy_rooms
    WHERE id = ? AND kind = 'private' AND owner_id = ? AND status = 'open'`, [roomId, userId]);
  if (!room) throw notFound('Room not found');
  if (await one(tx, `SELECT id FROM myanmar_rummy_rounds WHERE room_id = ?
    AND phase IN ('turn_draw','turn_discard','scoring_pending','needs_resolution')`, [roomId])) {
    throw badRequest('ကစားနေသော ပွဲ ရှိနေသဖြင့် ယခု ပြောင်းလို့မရပါ — ပွဲပြီးမှ ပြန်စမ်းပါ');
  }
  const current = JSON.parse(room.settings_json);
  const nextSettings = validateRummyRoomSettings({
    gameFee: settings?.gameFee ?? current.gameFee,
    loneRate: settings?.loneRate ?? current.loneRate,
    loneCards: settings?.loneCards ?? current.loneCards,
    turnSeconds: settings?.turnSeconds ?? current.turnSeconds,
    requirePure: settings?.requirePure ?? current.requirePure,
    allowAllJokers: settings?.allowAllJokers ?? current.allowAllJokers,
    maxJokersPerMeld: settings?.maxJokersPerMeld ?? current.maxJokersPerMeld,
    allowDiscardDrawn: settings?.allowDiscardDrawn ?? current.allowDiscardDrawn,
    minPureRuns: settings?.minPureRuns ?? current.minPureRuns,
    wrongShowContinues: settings?.wrongShowContinues ?? current.wrongShowContinues,
  }, adminPolicy);
  const nextSeats = seats ?? Number(room.seats);
  if (!Number.isInteger(nextSeats) || nextSeats < 3 || nextSeats > 6) {
    throw badRequest('ကစားသမား ၃ မှ ၆ ဦး အတွင်း ဖြစ်ရမည်');
  }
  const seated = await one(tx, 'SELECT COUNT(*) AS n FROM myanmar_rummy_members WHERE room_id = ?', [roomId]);
  if (Number(seated.n) > nextSeats) throw badRequest('ထိုင်ထားသူ အရေအတွက်ထက် နည်းသော ထိုင်ခုံ သတ်မှတ်လို့ မရပါ');
  const nextName = name !== undefined ? String(name).trim() : undefined;
  if (nextName !== undefined && (nextName.length < 1 || nextName.length > 60)) {
    throw badRequest('အမည် မမှန်ကန်ပါ');
  }
  await tx.execute({
    sql: `UPDATE myanmar_rummy_rooms SET seats = ?, settings_json = ?${nextName !== undefined ? ', name = ?' : ''} WHERE id = ?`,
    args: nextName !== undefined
      ? [nextSeats, JSON.stringify(nextSettings), nextName, roomId]
      : [nextSeats, JSON.stringify(nextSettings), roomId],
  });
  return {
    id: roomId,
    seats: nextSeats,
    name: nextName,
    settings: nextSettings,
  };
}

export async function joinRummyRoom(tx, { roomId, userId }) {
  const room = await one(tx, "SELECT id, seats, status, kind FROM myanmar_rummy_rooms WHERE id = ? AND status = 'open'", [roomId]);
  if (!room) throw notFound('Room not found');
  if (await one(tx, 'SELECT user_id FROM myanmar_rummy_members WHERE room_id = ? AND user_id = ?', [roomId, userId])) {
    await renewRummyRoomPresence(tx, roomId, userId);
    return { joined: true, replay: true };
  }
  if (await one(tx, `SELECT id FROM myanmar_rummy_rounds WHERE room_id = ?
    AND phase IN ('turn_draw','turn_discard','scoring_pending','needs_resolution')`, [roomId])) throw badRequest('ပွဲကစားနေစဉ် ဝင်၍မရပါ');
  if (await one(tx, `SELECT m.room_id FROM myanmar_rummy_members m JOIN myanmar_rummy_rooms r ON r.id = m.room_id
    WHERE m.user_id = ? AND r.status = 'open'`, [userId])) throw badRequest('အခြားပိုကာစားပွဲတွင် ထိုင်ထားပြီးဖြစ်သည်');
  const count = await one(tx, 'SELECT COUNT(*) AS n FROM myanmar_rummy_members WHERE room_id = ?', [roomId]);
  if (Number(count.n) >= Number(room.seats)) {
    const botIds = room.kind === 'public' ? await rummyBotIds(tx, roomId) : [];
    const members = await allRoomMembers(tx, roomId);
    const bot = members.find(id => botIds.includes(id));
    if (!bot) throw badRequest('စားပွဲပြည့်နေပါသည်');
    await tx.execute({ sql: 'DELETE FROM myanmar_rummy_members WHERE room_id=? AND user_id=?', args: [roomId, bot] });
  }
  await tx.execute({ sql: 'INSERT INTO myanmar_rummy_members(room_id,user_id) VALUES (?,?)', args: [roomId, userId] });
  await renewRummyRoomPresence(tx, roomId, userId);
  await fillRummyBotSeats(tx, roomId);
  return { joined: true, replay: false };
}

export async function leaveRummyRoom(tx, { roomId, userId }) {
  const room = await one(tx, "SELECT id, owner_id, kind FROM myanmar_rummy_rooms WHERE id = ? AND status = 'open'", [roomId]);
  if (!room) throw notFound('Room not found');
  if (!await one(tx, 'SELECT user_id FROM myanmar_rummy_members WHERE room_id = ? AND user_id = ?', [roomId, userId])) throw forbidden('Not a room member');
  const active = await one(tx, `SELECT id,phase FROM myanmar_rummy_rounds WHERE room_id = ?
    AND phase IN ('turn_draw','turn_discard','scoring_pending','needs_resolution')`, [roomId]);
  if (active) {
    // Retain the seat and reservation for the three-minute reconnect grace period.
    // A leave records the departure time, but never revives a presence that already expired.
    if (['turn_draw', 'turn_discard'].includes(active.phase)) {
      const now = Date.now();
      await tx.execute({ sql: `UPDATE myanmar_rummy_presence SET last_seen_ms=?
        WHERE round_id=? AND user_id=? AND last_seen_ms>?`, args: [now, active.id, userId, now - RUMMY_DISCONNECT_GRACE_MS] });
    }
    return { left: true, closed: false, grace: true };
  }
  if (room.kind === 'private' && Number(room.owner_id) === userId) {
    await tx.execute({ sql: "UPDATE myanmar_rummy_rooms SET status = 'closed' WHERE id = ?", args: [roomId] });
    await tx.execute({ sql: 'DELETE FROM myanmar_rummy_members WHERE room_id = ?', args: [roomId] });
    await tx.execute({ sql: 'DELETE FROM myanmar_rummy_room_presence WHERE room_id = ?', args: [roomId] });
    return { left: true, closed: true };
  }
  await tx.execute({ sql: 'DELETE FROM myanmar_rummy_members WHERE room_id = ? AND user_id = ?', args: [roomId, userId] });
  await clearRummyRoomPresence(tx, roomId, userId);
  await fillRummyBotSeats(tx, roomId);
  return { left: true, closed: false };
}

// Public waiting seats must not keep app-killed clients. Mid-hand players stay until the round
// settles; the next prune tick then drops them if they never returned.
export async function pruneOfflineRummyPublicMembers(tx, now = Date.now()) {
  if (!await one(tx, "SELECT name FROM sqlite_master WHERE type='table' AND name='myanmar_rummy_room_presence'")) return 0;
  const rooms = await all(tx, "SELECT id FROM myanmar_rummy_rooms WHERE kind = 'public' AND status = 'open'");
  let removed = 0;
  for (const room of rooms) {
    const bots = new Set(await rummyBotIds(tx, room.id));
    const active = await one(tx, `SELECT id FROM myanmar_rummy_rounds WHERE room_id = ?
      AND phase IN ('turn_draw','turn_discard','scoring_pending','needs_resolution')`, [room.id]);
    const members = await all(tx, 'SELECT user_id FROM myanmar_rummy_members WHERE room_id = ?', [room.id]);
    for (const row of members) {
      const userId = Number(row.user_id);
      if (bots.has(userId)) continue;
      if (await hasRummyRoomPresence(tx, room.id, userId, now, RUMMY_ROOM_PRESENCE_TTL_MS)) continue;
      if (active) {
        const round = await one(tx, 'SELECT state_json FROM myanmar_rummy_rounds WHERE id = ?', [active.id]);
        const players = round ? (JSON.parse(round.state_json).players ?? []) : [];
        if (players.includes(userId)) continue;
      }
      await tx.execute({ sql: 'DELETE FROM myanmar_rummy_members WHERE room_id = ? AND user_id = ?',
        args: [room.id, userId] });
      await clearRummyRoomPresence(tx, room.id, userId);
      removed += 1;
    }
    await fillRummyBotSeats(tx, room.id);
  }
  return removed;
}

async function allRoomMembers(tx, roomId) {
  return (await all(tx, 'SELECT user_id FROM myanmar_rummy_members WHERE room_id=?', [roomId])).map(row => Number(row.user_id));
}
