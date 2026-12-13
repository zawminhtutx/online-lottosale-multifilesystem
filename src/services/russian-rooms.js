import { all, one } from '../db.js';
import { badRequest, forbidden, notFound } from '../errors.js';
import { MAX_PLAYERS, MIN_PLAYERS } from './russian-cards.js';
import { assertRussianStakes, russianRates, russianSettings, russianTimes } from './russian-settings.js';
import { fillRussianBotSeats, russianBotIds } from './russian-bot.js';
import { russianMaximumLoss } from './russian-scoring.js';
import { resetRussianGameForEmptyRoom } from './russian-game.js';
import {
  RUSSIAN_PRESENCE_TTL_MS, clearRussianPresence, hasRussianPresence, renewRussianPresence,
} from './russian-presence.js';

// ရာရှင် tables. Two kinds, as both other games' rooms have:
//
//   private  a player opened it, said how a game at it is played, and may shut it again. Anybody
//            may walk in while there is a free seat — a table needs two to four players, and
//            waiting for invitations would leave most of them never filled.
//   public   the admin's, from the dashboard: the terms are the house's and the table stays open,
//            with the house's bots holding the seats nobody is in.
//
// A room is never closed for standing empty; its owner shuts it, or the admin shuts theirs.

const ROOM_COLUMNS = `r.id, r.owner_id, r.name, r.kind, r.mode, r.seats, r.arrange_seconds, r.status, r.created_at,
  r.top_rate, r.middle_rate, r.bottom_rate, r.top_trips_times, r.quads_times, r.straight_flush_times,
  (SELECT COUNT(*) FROM russian_room_members m WHERE m.room_id = r.id) AS member_count,
  -- Seats are counted in people: the house's bots hold the rest of them and give one up as each
  -- player arrives, so a table filled with bots is still a table to walk into (russian-bot.js).
  (SELECT COUNT(*) FROM russian_room_members m WHERE m.room_id = r.id
     AND m.user_id IN (SELECT CAST(value AS INTEGER) FROM settings WHERE key LIKE 'russian_bot_player_id_%')) AS bot_count,
  (SELECT g.id FROM russian_games g WHERE g.room_id = r.id AND g.status IN ('arranging', 'showdown')) AS game_id,
  (SELECT g.status FROM russian_games g WHERE g.room_id = r.id AND g.status IN ('arranging', 'showdown')) AS game_status`;
const roomRows = `SELECT ${ROOM_COLUMNS} FROM russian_rooms r`;

const shaped = (row) => {
  const people = Number(row.member_count) - Number(row.bot_count ?? 0);
  return {
    ...row,
    seats: Number(row.seats),
    arrange_seconds: Number(row.arrange_seconds),
    top_rate: Number(row.top_rate ?? 0),
    middle_rate: Number(row.middle_rate ?? 0),
    bottom_rate: Number(row.bottom_rate ?? 0),
    top_trips_times: Number(row.top_trips_times ?? 1),
    quads_times: Number(row.quads_times ?? 1),
    straight_flush_times: Number(row.straight_flush_times ?? 1),
    // The worst a seat at this table can be asked for, which is what it must show to be dealt in.
    // The ဒိုင် of a ဒိုင် table faces everybody and so needs the whole table's worth
    // (services/russian-scoring.js).
    hold: russianMaximumLoss({
      players: Math.max(2, Number(row.seats)),
      mode: row.mode,
      rates: russianRates(row),
      times: russianTimes(row),
    }),
    bot_count: Number(row.bot_count ?? 0),
    people_count: people,
    seats_left: Math.max(0, Number(row.seats) - people),
    playing: row.game_id !== null && row.game_id !== undefined,
  };
};

export async function russianRoom(tx, roomId) {
  const row = await one(tx, `${roomRows} WHERE r.id = ?`, [roomId]);
  return row ? shaped(row) : null;
}

export async function openRussianRooms(tx) {
  return (await all(tx, `${roomRows} WHERE r.status = 'open' ORDER BY r.kind DESC, r.id DESC`)).map(shaped);
}

// Every table the player is sitting at, and every open table they could walk into: one list, with
// `joined` saying which is which, because that is the one screen the app shows.
export async function russianLobby(tx, userId) {
  return (await all(tx, `SELECT ${ROOM_COLUMNS},
    EXISTS (SELECT 1 FROM russian_room_members m WHERE m.room_id = r.id AND m.user_id = ?) AS joined
    FROM russian_rooms r WHERE r.status = 'open' ORDER BY r.kind DESC, r.id DESC`, [userId]))
    .map((row) => ({ ...shaped(row), joined: Number(row.joined) === 1 }));
}

function assertRoomShape({ seats, arrangeSeconds }) {
  if (!Number.isInteger(seats) || seats < MIN_PLAYERS || seats > MAX_PLAYERS) {
    throw badRequest(`ကစားသမား ${MIN_PLAYERS} မှ ${MAX_PLAYERS} ဦး အတွင်း ဖြစ်ရမည်`);
  }
  if (!Number.isInteger(arrangeSeconds) || arrangeSeconds < 30 || arrangeSeconds > 300) {
    throw badRequest('ဖဲစီချိန် ၃၀ မှ ၃၀၀ စက္ကန့် အတွင်း ဖြစ်ရမည်');
  }
}

export async function createRussianRoom(tx, { userId, name, seats, arrangeSeconds, stakes, kind = 'private' }) {
  const settings = await russianSettings(tx);
  const shape = {
    seats: seats ?? settings.seats,
    mode: 'all_pairs',
    arrangeSeconds: arrangeSeconds ?? settings.arrange_seconds,
  };
  assertRoomShape(shape);
  // What the table is played for. The house's own tables take the admin's figures; a player's own
  // table takes the player's, and only those are held to the admin's ceilings
  // (services/russian-settings.js).
  const stake = {
    top_rate: stakes?.top_rate ?? settings.top_rate,
    middle_rate: stakes?.middle_rate ?? settings.middle_rate,
    bottom_rate: stakes?.bottom_rate ?? settings.bottom_rate,
    top_trips_times: stakes?.top_trips_times ?? settings.top_trips_times,
    quads_times: stakes?.quads_times ?? settings.quads_times,
    straight_flush_times: stakes?.straight_flush_times ?? settings.straight_flush_times,
  };
  if (kind !== 'public') await assertRussianStakes(tx, { rates: russianRates(stake), times: russianTimes(stake) });
  const room = await one(tx, `INSERT INTO russian_rooms(owner_id, name, kind, mode, seats, arrange_seconds,
      top_rate, middle_rate, bottom_rate, top_trips_times, quads_times, straight_flush_times)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    [userId, name ?? null, kind, shape.mode, shape.seats, shape.arrangeSeconds,
      stake.top_rate, stake.middle_rate, stake.bottom_rate,
      stake.top_trips_times, stake.quads_times, stake.straight_flush_times]);
  // The admin's tables are the house's and the admin does not sit at them; a player's own table
  // seats them at once, as opening it is how they sit down.
  if (kind === 'private') {
    await tx.execute({ sql: 'INSERT INTO russian_room_members(room_id, user_id) VALUES (?, ?)', args: [room.id, userId] });
  }
  await fillRussianBotSeats(tx, room.id);
  return russianRoom(tx, room.id);
}

async function applyRussianRoomUpdate(tx, roomId, room, { name, seats, arrangeSeconds, stakes }, { assertCeilings }) {
  if (await one(tx, `SELECT id FROM russian_games WHERE room_id = ? AND status IN ('arranging', 'showdown')`, [roomId])) {
    throw badRequest('ကစားနေသော ပွဲ ရှိနေသဖြင့် ယခု ပြောင်းလို့မရပါ — ပွဲပြီးမှ ပြန်စမ်းပါ');
  }
  const shape = {
    seats: seats ?? Number(room.seats),
    mode: 'all_pairs',
    arrangeSeconds: arrangeSeconds ?? Number(room.arrange_seconds),
  };
  assertRoomShape(shape);
  const seated = await one(tx, `SELECT COUNT(*) AS n FROM russian_room_members
    WHERE room_id = ? AND user_id NOT IN
      (SELECT CAST(value AS INTEGER) FROM settings WHERE key LIKE 'russian_bot_player_id_%')`, [roomId]);
  if (Number(seated.n) > shape.seats) throw badRequest('ထိုင်ထားသူ အရေအတွက်ထက် နည်းသော ထိုင်ခုံ သတ်မှတ်လို့ မရပါ');
  const stake = {
    top_rate: stakes?.top_rate ?? Number(room.top_rate),
    middle_rate: stakes?.middle_rate ?? Number(room.middle_rate),
    bottom_rate: stakes?.bottom_rate ?? Number(room.bottom_rate),
    top_trips_times: stakes?.top_trips_times ?? Number(room.top_trips_times),
    quads_times: stakes?.quads_times ?? Number(room.quads_times),
    straight_flush_times: stakes?.straight_flush_times ?? Number(room.straight_flush_times),
  };
  if (assertCeilings) await assertRussianStakes(tx, { rates: russianRates(stake), times: russianTimes(stake) });
  await tx.execute({ sql: `UPDATE russian_rooms SET seats = ?, mode = ?, arrange_seconds = ?,
      top_rate = ?, middle_rate = ?, bottom_rate = ?,
      top_trips_times = ?, quads_times = ?, straight_flush_times = ? WHERE id = ?`,
    args: [shape.seats, shape.mode, shape.arrangeSeconds,
      stake.top_rate, stake.middle_rate, stake.bottom_rate,
      stake.top_trips_times, stake.quads_times, stake.straight_flush_times, roomId] });
  if (name !== undefined) {
    await tx.execute({ sql: 'UPDATE russian_rooms SET name = ? WHERE id = ?', args: [name || null, roomId] });
  }
  await fillRussianBotSeats(tx, roomId);
  return russianRoom(tx, roomId);
}

export async function updateRussianRoom(tx, roomId, patch) {
  const room = await one(tx, `SELECT id, seats, mode, arrange_seconds, top_rate, middle_rate, bottom_rate,
    top_trips_times, quads_times, straight_flush_times FROM russian_rooms
    WHERE id = ? AND kind = 'public' AND status = 'open'`, [roomId]);
  if (!room) throw notFound('Room not found');
  return applyRussianRoomUpdate(tx, roomId, room, patch, { assertCeilings: false });
}

export async function updatePrivateRussianRoom(tx, roomId, userId, patch) {
  const room = await one(tx, `SELECT id, seats, mode, arrange_seconds, top_rate, middle_rate, bottom_rate,
    top_trips_times, quads_times, straight_flush_times FROM russian_rooms
    WHERE id = ? AND kind = 'private' AND owner_id = ? AND status = 'open'`, [roomId, userId]);
  if (!room) throw notFound('Room not found');
  return applyRussianRoomUpdate(tx, roomId, room, patch, { assertCeilings: true });
}

export async function joinRussianRoom(tx, roomId, userId) {
  const room = await one(tx, `SELECT id, seats FROM russian_rooms WHERE id = ? AND status = 'open'`, [roomId]);
  if (!room) throw notFound('Room not found');
  if (await one(tx, 'SELECT user_id FROM russian_room_members WHERE room_id = ? AND user_id = ?', [roomId, userId])) {
    await renewRussianPresence(tx, roomId, userId);
    await fillRussianBotSeats(tx, roomId);
    return russianRoom(tx, roomId);
  }
  // A game under way is played out by the seats that were dealt in; a new seat plays from the next
  // one. The seats are counted in people — one held by a bot is given up as a player arrives.
  const bots = await russianBotIds(tx);
  const people = (await all(tx, 'SELECT user_id FROM russian_room_members WHERE room_id = ?', [roomId]))
    .filter((row) => !bots.includes(Number(row.user_id)));
  if (people.length >= Number(room.seats)) throw badRequest(`စားပွဲ ပြည့်နေပါသည် — အများဆုံး ${room.seats} ဦး`);
  await tx.execute({ sql: 'INSERT INTO russian_room_members(room_id, user_id) VALUES (?, ?)', args: [roomId, userId] });
  await renewRussianPresence(tx, roomId, userId);
  await fillRussianBotSeats(tx, roomId);
  return russianRoom(tx, roomId);
}

export async function leaveRussianRoom(tx, roomId, userId) {
  const room = await one(tx, `SELECT r.id, r.kind FROM russian_rooms r
    JOIN russian_room_members m ON m.room_id = r.id
    WHERE r.id = ? AND m.user_id = ? AND r.status = 'open'`, [roomId, userId]);
  if (!room) throw notFound('Room not found');
  // Once no real player remains, cancel an arranging hand and return its holds; the room can then
  // be joined again with bot seats recalculated for the new players.
  await tx.execute({ sql: 'DELETE FROM russian_room_members WHERE room_id = ? AND user_id = ?', args: [roomId, userId] });
  await clearRussianPresence(tx, roomId, userId);
  const bots = await russianBotIds(tx);
  const people = await one(tx, `SELECT COUNT(*) AS n FROM russian_room_members
    WHERE room_id = ? AND user_id NOT IN (${bots.map(() => '?').join(',')})`, [roomId, ...bots]);
  if (Number(people.n) === 0) await resetRussianGameForEmptyRoom(tx, roomId);
  await fillRussianBotSeats(tx, roomId);
  return { ok: true };
}

// Public tables: drop humans who closed the app without leaving. Mid-hand seats stay until settle.
export async function pruneOfflineRussianPublicMembers(tx, now = Date.now()) {
  if (!await one(tx, "SELECT name FROM sqlite_master WHERE type='table' AND name='russian_room_presence'")) return 0;
  const bots = new Set(await russianBotIds(tx));
  const rooms = await all(tx, "SELECT id FROM russian_rooms WHERE kind = 'public' AND status = 'open'");
  let removed = 0;
  for (const room of rooms) {
    let roomRemoved = 0;
    const active = await one(tx, `SELECT id FROM russian_games WHERE room_id = ? AND status IN ('arranging', 'showdown')`, [room.id]);
    const members = await all(tx, 'SELECT user_id FROM russian_room_members WHERE room_id = ?', [room.id]);
    for (const row of members) {
      const userId = Number(row.user_id);
      if (bots.has(userId)) continue;
      if (await hasRussianPresence(tx, room.id, userId, now, RUSSIAN_PRESENCE_TTL_MS)) continue;
      if (active) {
        const inHand = await one(tx, 'SELECT user_id FROM russian_game_seats WHERE game_id = ? AND user_id = ?',
          [active.id, userId]);
        if (inHand) continue;
      }
      await tx.execute({ sql: 'DELETE FROM russian_room_members WHERE room_id = ? AND user_id = ?',
        args: [room.id, userId] });
      await clearRussianPresence(tx, room.id, userId);
      roomRemoved += 1;
    }
    if (roomRemoved) {
      const remaining = bots.size
        ? await one(tx, `SELECT COUNT(*) AS n FROM russian_room_members
            WHERE room_id = ? AND user_id NOT IN (${[...bots].map(() => '?').join(',')})`, [room.id, ...bots])
        : await one(tx, 'SELECT COUNT(*) AS n FROM russian_room_members WHERE room_id = ?', [room.id]);
      if (Number(remaining.n) === 0) await resetRussianGameForEmptyRoom(tx, room.id);
      removed += roomRemoved;
    }
    await fillRussianBotSeats(tx, room.id);
  }
  return removed;
}

export async function closeRussianRoom(tx, roomId, { userId = null, admin = false } = {}) {
  const room = await one(tx, `SELECT id, owner_id, kind FROM russian_rooms WHERE id = ? AND status = 'open'`, [roomId]);
  if (!room) throw notFound('Room not found');
  if (!admin && Number(room.owner_id) !== userId) throw forbidden('ကစားခန်း ဖွင့်ထားသူသာ ပိတ်နိုင်သည်');
  if (!admin && room.kind === 'public') throw forbidden('အများသုံး ကစားခန်းကို admin သာ ပိတ်နိုင်သည်');
  // The result is already financially settled at showdown. Once its viewing period has elapsed,
  // closing the room must not depend on a participant separately dismissing the result first.
  await tx.execute({ sql: `UPDATE russian_games SET status = 'settled', settled_at = datetime('now')
    WHERE room_id = ? AND status = 'showdown' AND showdown_until_ms <= ?`, args: [roomId, Date.now()] });
  if (await one(tx, `SELECT id FROM russian_games WHERE room_id = ? AND status IN ('arranging', 'showdown')`, [roomId])) {
    throw badRequest('ကစားနေသော ပွဲ ရှိနေပါသည် — ပွဲပြီးမှ ပိတ်နိုင်ပါမည်');
  }
  await tx.execute({ sql: 'DELETE FROM russian_room_members WHERE room_id = ?', args: [roomId] });
  await tx.execute({ sql: `UPDATE russian_rooms SET status = 'closed', closed_at = datetime('now') WHERE id = ?`, args: [roomId] });
  return { ok: true };
}
