import { Router } from 'express';
import { z } from 'zod';
import { all, db, one, withTransaction } from '../db.js';
import { requireRole } from '../auth.js';
import { badRequest, notFound } from '../errors.js';
import { config } from '../config.js';
import { joinOnlinePublicRoom, onlineShanEnabled, startOnlinePublicBotIfNeeded } from '../services/shan-online-public.js';
import { finishTestBotBanker } from '../services/shan-banker.js';
import { gamePointBalances } from '../services/game-points.js';
import { chargeRoomTime, roomHourPrice, roomRentTerms, roomTimeLeftMs } from '../services/shan-room-time.js';
import { requireRoomSeat } from '../services/shan-room.js';

export const router = Router();
router.use(requireRole('user', 'agent', 'master'));
const idSchema = z.coerce.number().int().positive();

router.get('/features', async (_req, res) => res.json({
  online_public_room: await onlineShanEnabled(db),
  // What opening a room costs and for how long, so the app can offer the hours before charging.
  room_rent: await roomRentTerms(db),
}));

router.use(async (_req, _res, next) => {
  const local = process.env.SHAN_LOCAL_GAME === '1' && process.env.NODE_ENV !== 'production' && config.dbUrl.startsWith('file:');
  if (local || await onlineShanEnabled(db)) return next();
  next(notFound());
});

router.post('/public-room/join', async (req, res) => {
  if (!await onlineShanEnabled(db)) throw notFound();
  res.json(await withTransaction((tx) => joinOnlinePublicRoom(tx, req.user.id)));
});

// Opening a room buys its time: the hours are charged to the player's game points up front and the
// room closes itself when they run out. While the price is zero the room is free and never expires.
router.post('/rooms', async (req, res) => {
  const { name, hours } = z.object({
    name: z.string().trim().min(1).max(60).optional(),
    hours: z.number().int().min(1).max(24).optional(),
  }).strict().parse(req.body);
  const room = await withTransaction(async (tx) => {
    const price = await roomHourPrice(tx);
    const row = await one(tx, `INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id, owner_id, status, created_at`, [req.user.id]);
    await tx.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [row.id, req.user.id] });
    if (name) await tx.execute({ sql: 'INSERT INTO settings(key, value) VALUES (?, ?)', args: [`shan_room_name:${row.id}`, name] });
    row.name = name ?? null;
    const rent = await chargeRoomTime(tx, { userId: req.user.id, roomId: row.id, hours: price === 0 ? null : (hours ?? 1) });
    row.expires_at = rent.expiresAt;
    row.paid_hours = rent.hours;
    row.paid_points = rent.points;
    if (await onlineShanEnabled(tx)) await startOnlinePublicBotIfNeeded(tx, row.id, { first: true });
    return row;
  });
  res.status(201).json(room);
});

router.get('/rooms', async (req, res) => {
  const rooms = await all(db, `SELECT r.id, r.owner_id, r.status, r.created_at, r.expires_at, r.kind, r.room_type, r.banker_bankroll,
    (SELECT value FROM settings WHERE key = 'shan_room_name:' || r.id) AS name,
    (SELECT COUNT(*) FROM shan_room_members WHERE room_id = r.id) AS member_count FROM shan_rooms r
    JOIN shan_room_members m ON m.room_id = r.id WHERE m.user_id = ? AND r.status = 'open' ORDER BY r.id DESC`, [req.user.id]);
  // The list shows each room's clock, like the table does: the hours were paid for up front and the
  // room closes itself when they run out, so a player can see which of their rooms is nearly up
  // without opening it. A free room (hour price 0) has no clock and carries null.
  const now = Date.now();
  for (const room of rooms) {
    room.server_now_ms = now;
    room.time_left_ms = roomTimeLeftMs(room.expires_at, now);
  }
  res.json(rooms);
});

router.get('/rooms/:roomId', async (req, res) => {
  const roomId = idSchema.parse(req.params.roomId);
  // kind / room_type / banker_bankroll: a public room needs no invitation, and a normal one fixes
  // what the banker puts up, so the table can say so before anybody takes the chair.
  const room = await one(db, `SELECT r.id, r.owner_id, r.created_at, r.expires_at, r.paid_hours, r.paid_points,
    r.kind, r.room_type, r.banker_bankroll,
    (SELECT value FROM settings WHERE key = 'shan_room_name:' || r.id) AS name FROM shan_rooms r
    JOIN shan_room_members m ON m.room_id = r.id
    WHERE r.id = ? AND r.status = 'open' AND m.user_id = ?`, [roomId, req.user.id]);
  if (!room) throw notFound('Room not found');
  room.members = await all(db, `SELECT u.id, u.username, u.name, u.name_mm FROM shan_room_members m
    JOIN users u ON u.id = m.user_id WHERE m.room_id = ? ORDER BY m.joined_at, u.id`, [roomId]);
  // The table shows each seat's player and point balance, so the room view
  // carries the same public figures the seats render.
  const botIds = new Set((await all(db, "SELECT value FROM settings WHERE key IN ('shan_local_bot_player_id', 'shan_local_funded_bot_player_id')")).map((row) => Number(row.value)));
  // The table shows a timer, so the room carries the time left and the clock it was read against.
  room.server_now_ms = Date.now();
  room.time_left_ms = roomTimeLeftMs(room.expires_at, room.server_now_ms);
  const balances = await gamePointBalances(db, room.members.map((member) => member.id));
  for (const member of room.members) {
    member.is_bot = botIds.has(Number(member.id));
    member.points = balances.get(Number(member.id)) ?? 0;
  }
  res.json(room);
});

router.post('/rooms/:roomId/close', async (req, res) => {
  const roomId = idSchema.parse(req.params.roomId);
  await withTransaction(async (tx) => {
    const room = await one(tx, "SELECT id FROM shan_rooms WHERE id = ? AND owner_id = ? AND status = 'open'", [roomId, req.user.id]);
    if (!room) throw notFound('Room not found');
    if (await one(tx, "SELECT key FROM settings WHERE key IN ('shan_online_public_room', 'shan_local_public_room') AND value = ?", [String(roomId)])) throw badRequest('Cannot close the public room');
    if (await one(tx, 'SELECT user_id FROM shan_room_members WHERE room_id = ? AND user_id <> ? LIMIT 1', [roomId, req.user.id])) throw badRequest('Other players are still in this room');
    const turn = await one(tx, "SELECT id, banker_is_bot FROM shan_banker_turns WHERE room_id = ? AND status = 'active'", [roomId]);
    if (turn && !turn.banker_is_bot) throw badRequest('Banker turn is still active');
    if (await one(tx, "SELECT b.id FROM shan_bets b JOIN shan_hands h ON h.id = b.hand_id JOIN shan_banker_turns t ON t.id = h.turn_id WHERE t.room_id = ? AND b.status = 'held' LIMIT 1", [roomId])) throw badRequest('A bet is still active');
    await tx.execute({ sql: 'DELETE FROM shan_room_members WHERE room_id = ? AND user_id = ?', args: [roomId, req.user.id] });
    if (turn) await finishTestBotBanker(tx, turn.id, { emptyRoom: true });
    await tx.execute({ sql: "UPDATE shan_rooms SET status = 'closed' WHERE id = ?", args: [roomId] });
    await tx.execute({ sql: "UPDATE shan_invites SET status = 'cancelled' WHERE room_id = ? AND status = 'pending'", args: [roomId] });
  });
  res.json({ ok: true });
});

router.post('/rooms/:roomId/leave', async (req, res) => {
  const roomId = idSchema.parse(req.params.roomId);
  await withTransaction(async (tx) => {
    const room = await one(tx, `SELECT r.owner_id FROM shan_rooms r JOIN shan_room_members m ON m.room_id = r.id
      WHERE r.id = ? AND r.status = 'open' AND m.user_id = ?`, [roomId, req.user.id]);
    if (!room) throw notFound('Room not found');
    const localPublic = process.env.SHAN_LOCAL_GAME === '1' && process.env.NODE_ENV !== 'production' && config.dbUrl.startsWith('file:') &&
      (await one(tx, `SELECT value FROM settings WHERE key = 'shan_local_public_room'`))?.value === String(roomId);
    const onlinePublic = await onlineShanEnabled(tx) &&
      (await one(tx, `SELECT value FROM settings WHERE key = 'shan_online_public_room'`))?.value === String(roomId);
    const publicRoom = localPublic || onlinePublic;
    const active = await one(tx, `SELECT id, banker_is_bot, banker_user_id FROM shan_banker_turns WHERE room_id = ? AND status = 'active'`, [roomId]);
    if (active) {
      const held = await one(tx, `SELECT b.id FROM shan_bets b JOIN shan_hands h ON h.id = b.hand_id
        WHERE h.turn_id = ? AND b.user_id = ? AND b.status = 'held'`, [active.id, req.user.id]);
      if (held || !active.banker_is_bot) throw badRequest('Cannot leave while your bet or banker turn is active');
    }
    await tx.execute({ sql: 'DELETE FROM shan_room_members WHERE room_id = ? AND user_id = ?', args: [roomId, req.user.id] });
    const next = await one(tx, 'SELECT user_id FROM shan_room_members WHERE room_id = ? ORDER BY joined_at, user_id LIMIT 1', [roomId]);
    if (!next && !publicRoom) {
      if (active?.banker_is_bot) await finishTestBotBanker(tx, active.id, { emptyRoom: true });
      await tx.execute({ sql: `UPDATE shan_rooms SET status = 'closed' WHERE id = ?`, args: [roomId] });
      await tx.execute({ sql: `UPDATE shan_invites SET status = 'cancelled' WHERE room_id = ? AND status = 'pending'`, args: [roomId] });
    } else if (next && room.owner_id === req.user.id) {
      await tx.execute({ sql: 'UPDATE shan_rooms SET owner_id = ? WHERE id = ?', args: [next.user_id, roomId] });
    }
  });
  res.json({ ok: true });
});

// Who to ask to the table: a player picked from those online now (user_id), or a name typed in
// (username — the player need not be online, and the room owner may not have them on any list).
// Exactly one of the two; the name is matched whole, letter case ignored.
const inviteeSchema = z
  .object({ user_id: z.number().int().positive().optional(), username: z.string().trim().min(1).max(50).optional() })
  .refine((body) => (body.user_id === undefined) !== (body.username === undefined),
    { message: 'ဖိတ်ကြားမည့် ကစားသမား တစ်ဦးကို ရွေးပါ' });

// The invitee as the row in users, or nothing: looked up inside the caller's transaction so a name
// typed in is read against the same database state as the room and the seats.
const findInvitee = (tx, { user_id: userId, username }) => one(tx,
  `SELECT id, username FROM users WHERE ${userId === undefined ? 'lower(username) = lower(?)' : 'id = ?'}
     AND role IN ('user', 'agent', 'master') AND status = 'active'`,
  [userId === undefined ? username : userId]);

router.post('/rooms/:roomId/invites', async (req, res) => {
  const roomId = idSchema.parse(req.params.roomId);
  const asked = inviteeSchema.parse(req.body);
  const invite = await withTransaction(async (tx) => {
    const member = await one(tx, `SELECT r.id, r.owner_id, r.kind FROM shan_rooms r JOIN shan_room_members m ON m.room_id = r.id
      WHERE r.id = ? AND r.status = 'open' AND m.user_id = ?`, [roomId, req.user.id]);
    if (!member) throw notFound('Room not found');
    // Invitations are the room owner's to send: a player who has no room of their own has nobody to
    // invite, and a guest cannot fill somebody else's table. Ownership follows the room — when an
    // owner leaves, the next player in becomes the owner and invites from then on.
    if (member.kind === 'public') throw badRequest('အများသုံး ကစားခန်းသို့ ဖိတ်စာ မလိုပါ — ကစားသမားတိုင်း ဝင်ကစားနိုင်သည်');
    if (Number(member.owner_id) !== req.user.id) throw badRequest('ဖိတ်ကြားခွင့်မရှိပါ — ကစားခန်း ဖွင့်ထားသူသာ ဖိတ်နိုင်သည်');
    const target = await findInvitee(tx, asked);
    if (!target) throw notFound(asked.username ? `“${asked.username}” အမည်ဖြင့် ကစားသမား မရှိပါ` : 'User not found');
    const inviteeId = Number(target.id);
    if (inviteeId === req.user.id) throw badRequest('မိမိကိုယ်ကို ဖိတ်လို့ မရပါ');
    if (await one(tx, 'SELECT user_id FROM shan_room_members WHERE room_id = ? AND user_id = ?', [roomId, inviteeId])) throw badRequest(`${target.username} ကစားခန်းအထဲတွင် ရှိနေပြီး ဖြစ်ပါသည်`);
    if (await one(tx, `SELECT id FROM shan_invites WHERE room_id = ? AND invitee_id = ? AND status = 'pending'`, [roomId, inviteeId])) throw badRequest(`${target.username} အတွက် ဖိတ်စာ ပို့ထားပြီး ဖြစ်ပါသည်`);
    return one(tx, `INSERT INTO shan_invites(room_id, inviter_id, invitee_id) VALUES (?, ?, ?) RETURNING id, room_id, inviter_id, invitee_id, status, created_at`, [roomId, req.user.id, inviteeId]);
  });
  res.status(201).json(invite);
});

router.get('/invites', async (req, res) => {
  res.json(await all(db, `SELECT i.id, i.room_id, i.inviter_id, i.created_at, u.username AS inviter_username,
    (SELECT value FROM settings WHERE key = 'shan_room_name:' || i.room_id) AS room_name
    FROM shan_invites i JOIN users u ON u.id = i.inviter_id JOIN shan_rooms r ON r.id = i.room_id
    WHERE i.invitee_id = ? AND i.status = 'pending' AND r.status = 'open' ORDER BY i.id DESC`, [req.user.id]));
});

router.post('/invites/:inviteId/respond', async (req, res) => {
  const inviteId = idSchema.parse(req.params.inviteId);
  const { accept } = z.object({ accept: z.boolean() }).parse(req.body);
  const result = await withTransaction(async (tx) => {
    const invite = await one(tx, `SELECT i.id, i.room_id FROM shan_invites i JOIN shan_rooms r ON r.id = i.room_id
      WHERE i.id = ? AND i.invitee_id = ? AND i.status = 'pending' AND r.status = 'open'`, [inviteId, req.user.id]);
    if (!invite) throw notFound('Invitation not found');
    if (accept) {
      const current = await one(tx, `SELECT h.id FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id
        WHERE t.room_id = ? AND t.status = 'active' AND
          (h.status = 'playing' OR (h.status = 'betting' AND EXISTS (SELECT 1 FROM shan_bets b WHERE b.hand_id = h.id AND b.status = 'held')))
        ORDER BY h.id DESC LIMIT 1`, [invite.room_id]);
      await requireRoomSeat(tx, invite.room_id, req.user.id);
      await tx.execute({ sql: 'INSERT OR IGNORE INTO shan_room_members(room_id, user_id, wait_for_hand_id) VALUES (?, ?, ?)', args: [invite.room_id, req.user.id, current?.id ?? null] });
    }
    await tx.execute({ sql: `UPDATE shan_invites SET status = ? WHERE id = ?`, args: [accept ? 'accepted' : 'declined', inviteId] });
    const seat = accept ? await one(tx, 'SELECT wait_for_hand_id FROM shan_room_members WHERE room_id = ? AND user_id = ?', [invite.room_id, req.user.id]) : null;
    return { room_id: invite.room_id, status: accept ? 'accepted' : 'declined',
      wait_for_next_hand: Boolean(seat?.wait_for_hand_id), wait_for_hand_id: seat?.wait_for_hand_id ?? null };
  });
  res.json(result);
});
