import { Router } from 'express';
import { z } from 'zod';
import { all, db, one, withTransaction } from '../db.js';
import { requireRole } from '../auth.js';
import { badRequest, notFound } from '../errors.js';
import { config } from '../config.js';
import { joinOnlinePublicRoom, onlineShanEnabled } from '../services/shan-online-public.js';
import { finishHumanBanker, finishTestBotBanker } from '../services/shan-banker.js';
import { gamePointBalances } from '../services/game-points.js';
import { chargeRoomTime, renewShanRoomTime, roomRentTerms, roomTimeLeftMs } from '../services/shan-room-time.js';
import { requireRoomSeat, roomBankerBankroll } from '../services/shan-room.js';
import {
  currentShanRates, defaultShanRates, ratesForShanRoom, saveShanRoomRates, SHAN_RATE_BOUNDS,
} from '../services/shan-rates.js';

export const router = Router();
router.use(requireRole('user', 'agent', 'master'));
const idSchema = z.coerce.number().int().positive();
const shanRateField = (key) => z.number().int()
  .min(SHAN_RATE_BOUNDS[key][0]).max(SHAN_RATE_BOUNDS[key][1]).optional();
const shanRatesBody = {
  pair_times: shanRateField('pair_times'),
  three_suit_times: shanRateField('three_suit_times'),
  trips_times: shanRateField('trips_times'),
};

// The house's own rooms, named either way a room can be public: the admin opened it (kind), or it
// is the one the game opens by itself when the first player walks in (the setting names it). The
// same test as services/shan-room.js isPublicShanRoom, in SQL, for the queries that need it inline.
const PUBLIC_ROOM_SQL = `(r.kind = 'public' OR EXISTS (SELECT 1 FROM settings s
  WHERE s.key IN ('shan_local_public_room', 'shan_online_public_room') AND s.value = CAST(r.id AS TEXT)))`;

// Whose room is it on a player's Room list? Theirs if they are sitting in it; theirs too, while it
// is a room of their own rather than the house's, if they opened it or were asked to it and said
// yes. A room stands for the hours it was paid for, so the player who opened it and the friends
// they asked keep it on their list through an empty moment and can walk back in.
const MY_ROOM_SQL = `EXISTS (SELECT 1 FROM shan_room_members m WHERE m.room_id = r.id AND m.user_id = ?)
  OR (NOT ${PUBLIC_ROOM_SQL} AND (r.owner_id = ?
    OR EXISTS (SELECT 1 FROM shan_invites i WHERE i.room_id = r.id AND i.invitee_id = ? AND i.status = 'accepted')))`;

router.get('/features', async (_req, res) => {
  const house = await currentShanRates(db);
  res.json({
    online_public_room: await onlineShanEnabled(db),
    // What opening a room costs and for how long, so the app can offer the hours before charging.
    room_rent: await roomRentTerms(db),
    // Private-room creator may set လျော်ငွေ အဆ within these bounds (defaults = house figures).
    payout_rates: house,
    payout_bounds: SHAN_RATE_BOUNDS,
  });
});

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
// room closes itself when they run out. A zero price makes the time free.
router.post('/rooms', async (req, res) => {
  const body = z.object({
    name: z.string().trim().min(1).max(60).optional(),
    hours: z.number().int().min(1).max(24).optional(),
    ...shanRatesBody,
  }).strict().parse(req.body);
  const room = await withTransaction(async (tx) => {
    const row = await one(tx, `INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id, owner_id, status, created_at`, [req.user.id]);
    await tx.execute({ sql: 'INSERT INTO shan_room_members(room_id, user_id) VALUES (?, ?)', args: [row.id, req.user.id] });
    if (body.name) await tx.execute({ sql: 'INSERT INTO settings(key, value) VALUES (?, ?)', args: [`shan_room_name:${row.id}`, body.name] });
    row.name = body.name ?? null;
    const house = await currentShanRates(tx);
    const rates = await saveShanRoomRates(tx, row.id, {
      pair_times: body.pair_times ?? house.pair_times,
      three_suit_times: body.three_suit_times ?? house.three_suit_times,
      trips_times: body.trips_times ?? house.trips_times,
    });
    row.payout_rates = rates;
    const rent = await chargeRoomTime(tx, { userId: req.user.id, roomId: row.id, hours: body.hours ?? 1 });
    row.expires_at = rent.expiresAt;
    row.paid_hours = rent.hours;
    row.paid_points = rent.points;
    // No bot is called for: the room is this player's, and they take the chair themselves with a
    // stake of their own choosing (POST /rooms/:id/banker, services/shan-banker.js).
    return row;
  });
  res.status(201).json(room);
});

// Owner may change လျော်ငွေ အဆ between banker turns (not mid-turn). Applies on the next ဒိုင်အလှည့်.
router.patch('/rooms/:roomId', async (req, res) => {
  const roomId = idSchema.parse(req.params.roomId);
  const body = z.object(shanRatesBody).strict().parse(req.body);
  const room = await withTransaction(async (tx) => {
    const row = await one(tx, `SELECT id, kind FROM shan_rooms WHERE id = ? AND owner_id = ? AND status = 'open'`,
      [roomId, req.user.id]);
    if (!row) throw notFound('Room not found');
    if (row.kind !== 'private') throw badRequest('အများသုံး စားပွဲ၏ အဆကို ပြင်၍ မရပါ');
    if (await one(tx, `SELECT id FROM shan_banker_turns WHERE room_id = ? AND status = 'active'`, [roomId])) {
      throw badRequest('ဒိုင်အလှည့် ကစားနေစဉ် အဆ ပြင်၍ မရပါ — ၅ လက်ပြီးမှ ပြန်စမ်းပါ');
    }
    const current = (await ratesForShanRoom(tx, roomId)) ?? defaultShanRates;
    const rates = await saveShanRoomRates(tx, roomId, {
      pair_times: body.pair_times ?? current.pair_times,
      three_suit_times: body.three_suit_times ?? current.three_suit_times,
      trips_times: body.trips_times ?? current.trips_times,
    });
    return { id: roomId, payout_rates: rates };
  });
  res.json(room);
});

router.get('/rooms', async (req, res) => {
  const rooms = await all(db, `SELECT r.id, r.owner_id, r.status, r.created_at, r.expires_at, r.kind, r.room_type, r.banker_bankroll,
    (SELECT value FROM settings WHERE key = 'shan_room_name:' || r.id) AS name,
    (SELECT COUNT(*) FROM shan_room_members WHERE room_id = r.id) AS member_count,
    EXISTS (SELECT 1 FROM shan_room_members m WHERE m.room_id = r.id AND m.user_id = ?) AS joined
    FROM shan_rooms r WHERE r.status = 'open' AND (${MY_ROOM_SQL}) ORDER BY r.id DESC`,
    [req.user.id, req.user.id, req.user.id, req.user.id]);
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

// Open private rooms visible to every player by name (UI hides numeric id). Join with Room ID or tap.
router.get('/private-rooms', async (req, res) => {
  const rooms = await all(db, `SELECT r.id, r.owner_id, r.status, r.created_at, r.expires_at, r.kind, r.room_type, r.banker_bankroll,
    (SELECT value FROM settings WHERE key = 'shan_room_name:' || r.id) AS name,
    (SELECT COUNT(*) FROM shan_room_members WHERE room_id = r.id) AS member_count,
    EXISTS (SELECT 1 FROM shan_room_members m WHERE m.room_id = r.id AND m.user_id = ?) AS joined
    FROM shan_rooms r WHERE r.status = 'open' AND NOT ${PUBLIC_ROOM_SQL} ORDER BY r.id DESC`, [req.user.id]);
  const now = Date.now();
  for (const room of rooms) {
    room.server_now_ms = now;
    room.time_left_ms = roomTimeLeftMs(room.expires_at, now);
    room.seats = 6;
    room.seats_left = Math.max(0, 6 - Number(room.member_count || 0));
  }
  res.json(rooms);
});

router.get('/rooms/:roomId', async (req, res) => {
  const roomId = idSchema.parse(req.params.roomId);
  // kind / room_type / banker_bankroll: a public room needs no invitation, and a normal one fixes
  // what the banker puts up, so the table can say so before anybody takes the chair.
  const room = await one(db, `SELECT r.id, r.owner_id, r.created_at, r.expires_at, r.paid_hours, r.paid_points,
    r.kind, r.room_type, r.banker_bankroll,
    (SELECT value FROM settings WHERE key = 'shan_room_name:' || r.id) AS name,
    EXISTS (SELECT 1 FROM shan_room_members m WHERE m.room_id = r.id AND m.user_id = ?) AS joined
    FROM shan_rooms r WHERE r.id = ? AND r.status = 'open' AND (${MY_ROOM_SQL})`,
    [req.user.id, roomId, req.user.id, req.user.id, req.user.id]);
  if (!room) throw notFound('Room not found');
  room.banker_bankroll = await roomBankerBankroll(db, roomId);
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
  room.payout_rates = await ratesForShanRoom(db, roomId);
  room.active_turn = Boolean(await one(db,
    `SELECT id FROM shan_banker_turns WHERE room_id = ? AND status = 'active'`, [roomId]));
  res.json(room);
});

router.post('/rooms/:roomId/renew', async (req, res) => {
  const roomId = idSchema.parse(req.params.roomId);
  const body = z.object({ hours: z.number().int().min(1).max(24), expected_expires_at: z.string().min(1).max(40),
    expected_price: z.number().int().min(0).safe() }).strict().parse(req.body);
  res.json(await withTransaction((tx) => renewShanRoomTime(tx, { userId: req.user.id, roomId, hours: body.hours,
    expectedExpiresAt: body.expected_expires_at, expectedPrice: body.expected_price })));
});

router.post('/rooms/:roomId/close', async (req, res) => {
  const roomId = idSchema.parse(req.params.roomId);
  await withTransaction(async (tx) => {
    const room = await one(tx, "SELECT id FROM shan_rooms WHERE id = ? AND owner_id = ? AND status = 'open'", [roomId, req.user.id]);
    if (!room) throw notFound('Room not found');
    if (await one(tx, "SELECT key FROM settings WHERE key IN ('shan_online_public_room', 'shan_local_public_room') AND value = ?", [String(roomId)])) throw badRequest('Cannot close the public room');
    if (await one(tx, 'SELECT user_id FROM shan_room_members WHERE room_id = ? AND user_id <> ? LIMIT 1', [roomId, req.user.id])) throw badRequest('Other players are still in this room');
    const turn = await one(tx, "SELECT id, banker_is_bot, banker_user_id FROM shan_banker_turns WHERE room_id = ? AND status = 'active'", [roomId]);
    if (await one(tx, "SELECT b.id FROM shan_bets b JOIN shan_hands h ON h.id = b.hand_id JOIN shan_banker_turns t ON t.id = h.turn_id WHERE t.room_id = ? AND b.status = 'held' LIMIT 1", [roomId])) throw badRequest('A bet is still active');
    // Alone with an active human banker: refund bankroll, then close. Bot bankers already settle via emptyRoom.
    if (turn && !turn.banker_is_bot) {
      if (Number(turn.banker_user_id) !== req.user.id) throw badRequest('Banker turn is still active');
      await finishHumanBanker(tx, turn.id, { emptyRoom: true });
    }
    await tx.execute({ sql: 'DELETE FROM shan_room_members WHERE room_id = ? AND user_id = ?', args: [roomId, req.user.id] });
    if (turn?.banker_is_bot) await finishTestBotBanker(tx, turn.id, { emptyRoom: true });
    await tx.execute({ sql: "UPDATE shan_rooms SET status = 'closed' WHERE id = ?", args: [roomId] });
    await tx.execute({ sql: "UPDATE shan_invites SET status = 'cancelled' WHERE room_id = ? AND status = 'pending'", args: [roomId] });
  });
  res.json({ ok: true });
});

// Join a private room by id: owner, accepted invite, existing member, or anyone who knows the room id.
router.post('/rooms/:roomId/join', async (req, res) => {
  const roomId = idSchema.parse(req.params.roomId);
  const result = await withTransaction(async (tx) => {
    const room = await one(tx, `SELECT r.id FROM shan_rooms r WHERE r.id = ? AND r.status = 'open'
      AND NOT ${PUBLIC_ROOM_SQL}`, [roomId]);
    if (!room) throw notFound('Room not found');
    // A hand being played is watched out, as it is for anybody joining mid-game.
    const current = await one(tx, `SELECT h.id FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id
      WHERE t.room_id = ? AND t.status = 'active' AND
        (h.status = 'playing' OR (h.status = 'betting' AND EXISTS (SELECT 1 FROM shan_bets b WHERE b.hand_id = h.id AND b.status = 'held')))
      ORDER BY h.id DESC LIMIT 1`, [roomId]);
    await requireRoomSeat(tx, roomId, req.user.id);
    await tx.execute({ sql: 'INSERT OR IGNORE INTO shan_room_members(room_id, user_id, wait_for_hand_id) VALUES (?, ?, ?)',
      args: [roomId, req.user.id, current?.id ?? null] });
    await tx.execute({ sql: 'DELETE FROM settings WHERE key = ?', args: [`shan_absent_seat:${roomId}:${req.user.id}`] });
    const seat = await one(tx, 'SELECT wait_for_hand_id FROM shan_room_members WHERE room_id = ? AND user_id = ?', [roomId, req.user.id]);
    return { id: roomId, wait_for_next_hand: Boolean(seat?.wait_for_hand_id), wait_for_hand_id: seat?.wait_for_hand_id ?? null };
  });
  res.json(result);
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
    const others = await one(tx, 'SELECT user_id FROM shan_room_members WHERE room_id = ? AND user_id <> ? LIMIT 1',
      [roomId, req.user.id]);
    if (active) {
      const held = await one(tx, `SELECT b.id FROM shan_bets b JOIN shan_hands h ON h.id = b.hand_id
        WHERE h.turn_id = ? AND b.user_id = ? AND b.status = 'held'`, [active.id, req.user.id]);
      if (held) throw badRequest('Cannot leave while your bet or banker turn is active');
      // Private room, alone: the human banker may walk out and get the bankroll back.
      const soloBankerLeave = !publicRoom && !active.banker_is_bot
        && Number(active.banker_user_id) === req.user.id && !others;
      if (!active.banker_is_bot && !soloBankerLeave) {
        throw badRequest('Cannot leave while your bet or banker turn is active');
      }
      if (soloBankerLeave) await finishHumanBanker(tx, active.id, { emptyRoom: true });
    }
    await tx.execute({ sql: 'DELETE FROM shan_room_members WHERE room_id = ? AND user_id = ?', args: [roomId, req.user.id] });
    const next = await one(tx, 'SELECT user_id FROM shan_room_members WHERE room_id = ? ORDER BY joined_at, user_id LIMIT 1', [roomId]);
    // An empty room is not a closed room. It stands for the hours it was paid for: its owner and the
    // friends they asked keep it on their Room list and may walk back in (POST /rooms/:id/join).
    // Only its own clock running out (services/shan-room-time.js) or its owner shutting it
    // (POST /rooms/:id/close) ends it — and the room stays the owner's either way, so stepping out
    // for a moment does not hand it, or the right to invite, to somebody else.
    if (!next && !publicRoom && active?.banker_is_bot) await finishTestBotBanker(tx, active.id, { emptyRoom: true });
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
