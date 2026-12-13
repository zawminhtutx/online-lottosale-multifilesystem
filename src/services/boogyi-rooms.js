import { all, one } from '../db.js';
import { badRequest, forbidden, notFound } from '../errors.js';
import { MAX_PLAYERS, MIN_PLAYERS } from './boogyi-cards.js';
import {
  assertBoogyiPayoutRates, boogyiPayoutRates, boogyiRoomRates, boogyiSettings, saveBoogyiRoomRates,
} from './boogyi-settings.js';
import { boogyiBotIds, fillBoogyiBotSeats } from './boogyi-bot.js';
import { BOOGYI_PRESENCE_TTL_MS, clearBoogyiPresence, hasBoogyiPresence, renewBoogyiPresence } from './boogyi-presence.js';

const nameKey = (roomId) => `boogyi_room_name:${roomId}`;

const ROOM_COLUMNS = `r.id, r.owner_id, r.kind, r.seats, r.bet_min, r.bet_max, r.status, r.created_at,
  (SELECT value FROM settings WHERE key = 'boogyi_room_name:' || r.id) AS name,
  (SELECT COUNT(*) FROM boogyi_room_members m WHERE m.room_id = r.id) AS member_count,
  (SELECT COUNT(*) FROM boogyi_room_members m WHERE m.room_id = r.id
     AND m.user_id IN (SELECT CAST(value AS INTEGER) FROM settings WHERE key LIKE 'boogyi_bot_player_id_%')) AS bot_count,
  (SELECT g.id FROM boogyi_games g WHERE g.room_id = r.id
     AND g.status IN ('banker_ask', 'betting', 'arranging', 'showdown')) AS game_id`;
const roomRows = `SELECT ${ROOM_COLUMNS} FROM boogyi_rooms r`;

const shaped = async (tx, row) => {
  const people = Number(row.member_count) - Number(row.bot_count ?? 0);
  const payout = row.kind === 'private'
    ? ((await boogyiRoomRates(tx, row.id)) ?? boogyiPayoutRates(await boogyiSettings(tx)))
    : boogyiPayoutRates(await boogyiSettings(tx));
  return {
    ...row,
    bot_count: Number(row.bot_count ?? 0),
    people_count: people,
    seats_left: Math.max(0, Number(row.seats) - people),
    playing: row.game_id !== null && row.game_id !== undefined,
    payout_rates: payout,
  };
};

export async function boogyiRoom(tx, roomId) {
  const row = await one(tx, `${roomRows} WHERE r.id = ?`, [roomId]);
  return row ? shaped(tx, row) : null;
}

export async function openBoogyiRooms(tx) {
  const rows = await all(tx, `${roomRows} WHERE r.status = 'open' ORDER BY r.kind DESC, r.id DESC`);
  return Promise.all(rows.map((row) => shaped(tx, row)));
}

export async function boogyiLobby(tx, userId) {
  const rows = await all(tx, `SELECT ${ROOM_COLUMNS},
    EXISTS (SELECT 1 FROM boogyi_room_members m WHERE m.room_id = r.id AND m.user_id = ?) AS joined
    FROM boogyi_rooms r WHERE r.status = 'open' ORDER BY r.kind DESC, r.id DESC`, [userId]);
  return Promise.all(rows.map(async (row) => ({ ...await shaped(tx, row), joined: Number(row.joined) === 1 })));
}

export async function createBoogyiRoom(tx, { userId, name, seats, betMin, betMax, payoutRates, kind = 'private' }) {
  const settings = await boogyiSettings(tx);
  const nextSeats = seats ?? settings.seats;
  const nextMin = betMin ?? settings.bet_min;
  const nextMax = betMax ?? settings.bet_max;
  if (!Number.isInteger(nextSeats) || nextSeats < MIN_PLAYERS || nextSeats > MAX_PLAYERS) {
    throw badRequest(`ကစားသမား ${MIN_PLAYERS} မှ ${MAX_PLAYERS} ဦး အတွင်း ဖြစ်ရမည်`);
  }
  if (!Number.isSafeInteger(nextMin) || nextMin < 0 || nextMin > settings.bet_max) {
    throw badRequest(`လောင်းငွေ အနည်းဆုံးသည် ၀ မှ ${settings.bet_max} အတွင်း ဖြစ်ရမည်`);
  }
  if (!Number.isSafeInteger(nextMax) || nextMax < nextMin || nextMax > settings.bet_max) {
    throw badRequest(`လောင်းငွေ အများဆုံးသည် ${nextMin} မှ ${settings.bet_max} အတွင်း ဖြစ်ရမည်`);
  }
  const room = await one(tx, `INSERT INTO boogyi_rooms(owner_id, kind, seats, bet_min, bet_max)
    VALUES (?, ?, ?, ?, ?) RETURNING id`, [userId, kind, nextSeats, nextMin, nextMax]);
  if (name) await tx.execute({ sql: 'INSERT INTO settings(key, value) VALUES (?, ?)', args: [nameKey(room.id), name] });
  if (kind === 'private') {
    await tx.execute({ sql: 'INSERT INTO boogyi_room_members(room_id, user_id) VALUES (?, ?)', args: [room.id, userId] });
    const house = boogyiPayoutRates(settings);
    await saveBoogyiRoomRates(tx, room.id, {
      suit_or_pair_times: payoutRates?.suit_or_pair_times ?? house.suit_or_pair_times,
      suited_five_times: payoutRates?.suited_five_times ?? house.suited_five_times,
      bu_lay_times: payoutRates?.bu_lay_times ?? house.bu_lay_times,
      boogyi_times: payoutRates?.boogyi_times ?? house.boogyi_times,
    });
  } else {
    await fillBoogyiBotSeats(tx, room.id);
  }
  return boogyiRoom(tx, room.id);
}

async function applyBoogyiRoomUpdate(tx, roomId, room, { name, seats, betMin, betMax, payoutRates }) {
  if (await one(tx, `SELECT id FROM boogyi_games WHERE room_id = ? AND status IN
    ('banker_ask', 'betting', 'arranging', 'showdown')`, [roomId])) {
    throw badRequest('ကစားနေသော ပွဲ ရှိနေသဖြင့် ယခု ပြောင်းလို့မရပါ — ပွဲပြီးမှ ပြန်စမ်းပါ');
  }
  const settings = await boogyiSettings(tx);
  const next = {
    seats: seats ?? Number(room.seats),
    betMin: betMin ?? Number(room.bet_min),
    betMax: betMax ?? Number(room.bet_max),
  };
  if (!Number.isInteger(next.seats) || next.seats < MIN_PLAYERS || next.seats > MAX_PLAYERS) {
    throw badRequest(`ကစားသမား ${MIN_PLAYERS} မှ ${MAX_PLAYERS} ဦး အတွင်း ဖြစ်ရမည်`);
  }
  if (next.betMin > next.betMax || next.betMax > settings.bet_max) {
    throw badRequest('လောင်းငွေ အပိုင်းအခြား မမှန်ကန်ပါ');
  }
  const seated = await one(tx, 'SELECT COUNT(*) AS n FROM boogyi_room_members WHERE room_id = ?', [roomId]);
  if (Number(seated.n) > next.seats) throw badRequest('ထိုင်ထားသူ အရေအတွက်ထက် နည်းသော ထိုင်ခုံ သတ်မှတ်လို့ မရပါ');
  await tx.execute({ sql: 'UPDATE boogyi_rooms SET seats = ?, bet_min = ?, bet_max = ? WHERE id = ?',
    args: [next.seats, next.betMin, next.betMax, roomId] });
  if (payoutRates) {
    const current = (await boogyiRoomRates(tx, roomId)) ?? boogyiPayoutRates(settings);
    await saveBoogyiRoomRates(tx, roomId, {
      suit_or_pair_times: payoutRates.suit_or_pair_times ?? current.suit_or_pair_times,
      suited_five_times: payoutRates.suited_five_times ?? current.suited_five_times,
      bu_lay_times: payoutRates.bu_lay_times ?? current.bu_lay_times,
      boogyi_times: payoutRates.boogyi_times ?? current.boogyi_times,
    });
  }
  if (name !== undefined) {
    if (name) {
      await tx.execute({ sql: `INSERT INTO settings(key, value, updated_at) VALUES (?, ?, datetime('now'))
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, args: [nameKey(roomId), name] });
    } else await tx.execute({ sql: 'DELETE FROM settings WHERE key = ?', args: [nameKey(roomId)] });
  }
  return boogyiRoom(tx, roomId);
}

export async function updateBoogyiRoom(tx, roomId, patch) {
  const room = await one(tx, `SELECT id, seats, bet_min, bet_max FROM boogyi_rooms
    WHERE id = ? AND kind = 'public' AND status = 'open'`, [roomId]);
  if (!room) throw notFound('Room not found');
  return applyBoogyiRoomUpdate(tx, roomId, room, patch);
}

export async function updatePrivateBoogyiRoom(tx, roomId, userId, patch) {
  const room = await one(tx, `SELECT id, seats, bet_min, bet_max FROM boogyi_rooms
    WHERE id = ? AND kind = 'private' AND owner_id = ? AND status = 'open'`, [roomId, userId]);
  if (!room) throw notFound('Room not found');
  if (patch.payoutRates) assertBoogyiPayoutRates({
    ...(await boogyiRoomRates(tx, roomId) ?? boogyiPayoutRates(await boogyiSettings(tx))),
    ...patch.payoutRates,
  });
  return applyBoogyiRoomUpdate(tx, roomId, room, patch);
}

export async function joinBoogyiRoom(tx, roomId, userId) {
  const room = await one(tx, `SELECT id, seats FROM boogyi_rooms WHERE id = ? AND status = 'open'`, [roomId]);
  if (!room) throw notFound('Room not found');
  if (await one(tx, 'SELECT user_id FROM boogyi_room_members WHERE room_id = ? AND user_id = ?', [roomId, userId])) {
    await renewBoogyiPresence(tx, roomId, userId);
    return boogyiRoom(tx, roomId);
  }
  const bots = await boogyiBotIds(tx);
  const people = (await all(tx, 'SELECT user_id FROM boogyi_room_members WHERE room_id = ?', [roomId]))
    .filter((row) => !bots.includes(Number(row.user_id)));
  if (people.length >= Number(room.seats)) throw badRequest(`စားပွဲ ပြည့်နေပါသည် — အများဆုံး ${room.seats} ဦး`);
  // Kick one bot if needed to free a seat when humans join a full-of-bots table mid-wait.
  if (people.length + 1 > Number(room.seats) - 0) {
    /* seats counted in people; bots yield via fill */
  }
  await tx.execute({ sql: 'INSERT INTO boogyi_room_members(room_id, user_id) VALUES (?, ?)', args: [roomId, userId] });
  await renewBoogyiPresence(tx, roomId, userId);
  await fillBoogyiBotSeats(tx, roomId);
  return boogyiRoom(tx, roomId);
}

export async function leaveBoogyiRoom(tx, roomId, userId) {
  const seat = await one(tx, `SELECT m.user_id FROM boogyi_room_members m JOIN boogyi_rooms r ON r.id = m.room_id
    WHERE m.room_id = ? AND m.user_id = ? AND r.status = 'open'`, [roomId, userId]);
  if (!seat) throw notFound('Room not found');
  // Same as ရာရှင် / ဘစ်ဂျူး: leaving always drops membership. A live hand keeps its
  // boogyi_game_seats row so the clock can finish bets/arrange/timeouts for that seat.
  await tx.execute({ sql: 'DELETE FROM boogyi_room_members WHERE room_id = ? AND user_id = ?', args: [roomId, userId] });
  await clearBoogyiPresence(tx, roomId, userId);
  await fillBoogyiBotSeats(tx, roomId);
  return { ok: true };
}

// Public tables must not keep humans who closed the app without leaving. Mid-hand seats stay so
// the clock can finish; waiting-only ghosts are removed after table-poll presence expires.
export async function pruneOfflineBoogyiPublicMembers(tx, now = Date.now()) {
  if (!await one(tx, "SELECT name FROM sqlite_master WHERE type='table' AND name='boogyi_room_presence'")) return 0;
  const bots = new Set(await boogyiBotIds(tx));
  const rooms = await all(tx, "SELECT id FROM boogyi_rooms WHERE kind = 'public' AND status = 'open'");
  let removed = 0;
  for (const room of rooms) {
    const active = await one(tx, `SELECT id FROM boogyi_games WHERE room_id = ? AND status IN
      ('banker_ask', 'betting', 'arranging', 'showdown')`, [room.id]);
    const members = await all(tx, 'SELECT user_id FROM boogyi_room_members WHERE room_id = ?', [room.id]);
    for (const row of members) {
      const userId = Number(row.user_id);
      if (bots.has(userId)) continue;
      if (await hasBoogyiPresence(tx, room.id, userId, now, BOOGYI_PRESENCE_TTL_MS)) continue;
      if (active) {
        const inHand = await one(tx, 'SELECT user_id FROM boogyi_game_seats WHERE game_id = ? AND user_id = ?',
          [active.id, userId]);
        if (inHand) continue;
      }
      await tx.execute({ sql: 'DELETE FROM boogyi_room_members WHERE room_id = ? AND user_id = ?',
        args: [room.id, userId] });
      await clearBoogyiPresence(tx, room.id, userId);
      removed += 1;
    }
    await fillBoogyiBotSeats(tx, room.id);
  }
  return removed;
}

export async function closeBoogyiRoom(tx, roomId, { userId = null, admin = false } = {}) {
  const room = await one(tx, `SELECT id, owner_id, kind FROM boogyi_rooms WHERE id = ? AND status = 'open'`, [roomId]);
  if (!room) throw notFound('Room not found');
  if (!admin && Number(room.owner_id) !== userId) throw forbidden('ကစားခန်း ဖွင့်ထားသူသာ ပိတ်နိုင်သည်');
  if (!admin && room.kind === 'public') throw forbidden('အများသုံး ကစားခန်းကို admin သာ ပိတ်နိုင်သည်');
  if (await one(tx, `SELECT id FROM boogyi_games WHERE room_id = ? AND status IN
    ('banker_ask','betting','arranging','showdown')`, [roomId])) {
    throw badRequest('ကစားနေသော ပွဲ ရှိနေပါသည် — ပွဲပြီးမှ ပိတ်နိုင်ပါမည်');
  }
  await tx.execute({ sql: 'DELETE FROM boogyi_room_members WHERE room_id = ?', args: [roomId] });
  await tx.execute({ sql: `UPDATE boogyi_rooms SET status = 'closed', closed_at = datetime('now') WHERE id = ?`, args: [roomId] });
  return { ok: true };
}

export async function boogyiRoomTerms(tx) {
  const settings = await boogyiSettings(tx);
  return {
    bet_min: settings.bet_min,
    bet_max: settings.bet_max,
    seats: settings.seats,
    arrange_seconds: settings.arrange_seconds,
    banker_ask_seconds: settings.banker_ask_seconds,
    betting_seconds: settings.betting_seconds,
    showdown_seconds: settings.showdown_seconds,
    min_players: MIN_PLAYERS,
    max_players: MAX_PLAYERS,
    payout_rates: boogyiPayoutRates(settings),
  };
}
