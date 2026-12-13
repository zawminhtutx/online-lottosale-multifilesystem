import { all, one } from '../db.js';
import { badRequest, forbidden, notFound } from '../errors.js';
import { MAX_PLAYERS, MIN_PLAYERS } from './big2-cards.js';
import { assertRoomStakes, big2Settings } from './big2-settings.js';
import { big2BotIds, fillBig2BotSeats } from './big2-bot.js';
import { standInForBig2Seat } from './big2-game.js';
import {
  BIG2_PRESENCE_TTL_MS, clearBig2Presence, hasBig2Presence, renewBig2Presence,
} from './big2-presence.js';

// Big 2 tables. Two kinds, as the other game's rooms have:
//
//   private  a player opened it, named what it is played for, and may shut it again. Anybody may
//            walk in while there is a free seat — a table needs two to four players and sitting
//            waiting for invitations would leave most of them never filled.
//   public   the admin's, from the dashboard: the stakes are the house's and the table stays open.
//
// A room is never closed for standing empty; its owner shuts it, or the admin shuts theirs.

const nameKey = (roomId) => `big2_room_name:${roomId}`;

// One list of columns, so a room reads the same whether it is asked for on its own or in the lobby.
const ROOM_COLUMNS = `r.id, r.owner_id, r.kind, r.seats, r.per_card, r.base_stake, r.settle_all, r.status, r.created_at,
  (SELECT value FROM settings WHERE key = 'big2_room_name:' || r.id) AS name,
  (SELECT COUNT(*) FROM big2_room_members m WHERE m.room_id = r.id) AS member_count,
  -- Seats are counted in people: the house's bots hold the rest of them and give one up as each
  -- player arrives, so a table filled with bots is still a table to walk into (big2-bot.js).
  (SELECT COUNT(*) FROM big2_room_members m WHERE m.room_id = r.id
     AND m.user_id IN (SELECT CAST(value AS INTEGER) FROM settings WHERE key LIKE 'big2_bot_player_id_%')) AS bot_count,
  (SELECT g.id FROM big2_games g WHERE g.room_id = r.id AND g.status = 'playing') AS game_id`;
const roomRows = `SELECT ${ROOM_COLUMNS} FROM big2_rooms r`;

const shaped = (row) => {
  const people = Number(row.member_count) - Number(row.bot_count ?? 0);
  return {
    ...row,
    settle_all: Number(row.settle_all) === 1,
    bot_count: Number(row.bot_count ?? 0),
    people_count: people,
    seats_left: Math.max(0, Number(row.seats) - people),
    playing: row.game_id !== null && row.game_id !== undefined,
  };
};

export async function big2Room(tx, roomId) {
  const row = await one(tx, `${roomRows} WHERE r.id = ?`, [roomId]);
  return row ? shaped(row) : null;
}

export async function openBig2Rooms(tx) {
  return (await all(tx, `${roomRows} WHERE r.status = 'open' ORDER BY r.kind DESC, r.id DESC`)).map(shaped);
}

// Every table the player is sitting at, and every open table they could walk into: one list, with
// `joined` saying which is which, because that is the one screen the app shows.
export async function big2Lobby(tx, userId) {
  return (await all(tx, `SELECT ${ROOM_COLUMNS},
    EXISTS (SELECT 1 FROM big2_room_members m WHERE m.room_id = r.id AND m.user_id = ?) AS joined
    FROM big2_rooms r WHERE r.status = 'open' ORDER BY r.kind DESC, r.id DESC`, [userId]))
    .map((row) => ({ ...shaped(row), joined: Number(row.joined) === 1 }));
}

export async function createBig2Room(tx, { userId, name, seats, perCard, baseStake, settleAll, kind = 'private' }) {
  if (!Number.isInteger(seats) || seats < MIN_PLAYERS || seats > MAX_PLAYERS) {
    throw badRequest(`ကစားသမား ${MIN_PLAYERS} မှ ${MAX_PLAYERS} ဦး အတွင်း ဖြစ်ရမည်`);
  }
  await assertRoomStakes(tx, { perCard, baseStake });
  const room = await one(tx, `INSERT INTO big2_rooms(owner_id, kind, seats, per_card, base_stake, settle_all)
    VALUES (?, ?, ?, ?, ?, ?) RETURNING id`, [userId, kind, seats, perCard, baseStake, settleAll ? 1 : 0]);
  if (name) await tx.execute({ sql: 'INSERT INTO settings(key, value) VALUES (?, ?)', args: [nameKey(room.id), name] });
  // The admin's tables are the house's and the admin does not sit at them; a player's own table
  // seats them at once, as opening it is how they sit down.
  if (kind === 'private') {
    await tx.execute({ sql: 'INSERT INTO big2_room_members(room_id, user_id) VALUES (?, ?)', args: [room.id, userId] });
  } else {
    // The house's own table is kept filled, so whoever walks in first can start a game at once
    // (services/big2-bot.js). A player's own table never has a bot in it.
    await fillBig2BotSeats(tx, room.id);
  }
  return big2Room(tx, room.id);
}

async function applyBig2RoomUpdate(tx, roomId, room, { name, seats, perCard, baseStake, settleAll }) {
  if (await one(tx, `SELECT id FROM big2_games WHERE room_id = ? AND status = 'playing'`, [roomId])) {
    throw badRequest('ကစားနေသော ပွဲ ရှိနေသဖြင့် ယခု ပြောင်းလို့မရပါ — ပွဲပြီးမှ ပြန်စမ်းပါ');
  }
  const next = {
    seats: seats ?? Number(room.seats),
    perCard: perCard ?? Number(room.per_card),
    baseStake: baseStake ?? Number(room.base_stake),
    settleAll: settleAll ?? Number(room.settle_all) === 1,
  };
  if (!Number.isInteger(next.seats) || next.seats < MIN_PLAYERS || next.seats > MAX_PLAYERS) {
    throw badRequest(`ကစားသမား ${MIN_PLAYERS} မှ ${MAX_PLAYERS} ဦး အတွင်း ဖြစ်ရမည်`);
  }
  await assertRoomStakes(tx, { perCard: next.perCard, baseStake: next.baseStake });
  const seated = await one(tx, 'SELECT COUNT(*) AS n FROM big2_room_members WHERE room_id = ?', [roomId]);
  if (Number(seated.n) > next.seats) throw badRequest('ထိုင်ထားသူ အရေအတွက်ထက် နည်းသော ထိုင်ခုံ သတ်မှတ်လို့ မရပါ');
  await tx.execute({ sql: 'UPDATE big2_rooms SET seats = ?, per_card = ?, base_stake = ?, settle_all = ? WHERE id = ?',
    args: [next.seats, next.perCard, next.baseStake, next.settleAll ? 1 : 0, roomId] });
  if (name !== undefined) {
    if (name) {
      await tx.execute({ sql: `INSERT INTO settings(key, value, updated_at) VALUES (?, ?, datetime('now'))
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, args: [nameKey(roomId), name] });
    } else await tx.execute({ sql: 'DELETE FROM settings WHERE key = ?', args: [nameKey(roomId)] });
  }
  return big2Room(tx, roomId);
}

export async function updateBig2Room(tx, roomId, patch) {
  const room = await one(tx, `SELECT id, seats, per_card, base_stake, settle_all FROM big2_rooms
    WHERE id = ? AND kind = 'public' AND status = 'open'`, [roomId]);
  if (!room) throw notFound('Room not found');
  return applyBig2RoomUpdate(tx, roomId, room, patch);
}

/** Private-room owner edits stakes between games. */
export async function updatePrivateBig2Room(tx, roomId, userId, patch) {
  const room = await one(tx, `SELECT id, seats, per_card, base_stake, settle_all FROM big2_rooms
    WHERE id = ? AND kind = 'private' AND owner_id = ? AND status = 'open'`, [roomId, userId]);
  if (!room) throw notFound('Room not found');
  return applyBig2RoomUpdate(tx, roomId, room, patch);
}

export async function joinBig2Room(tx, roomId, userId) {
  const room = await one(tx, `SELECT id, seats FROM big2_rooms WHERE id = ? AND status = 'open'`, [roomId]);
  if (!room) throw notFound('Room not found');
  if (await one(tx, 'SELECT user_id FROM big2_room_members WHERE room_id = ? AND user_id = ?', [roomId, userId])) {
    await renewBig2Presence(tx, roomId, userId);
    return big2Room(tx, roomId);
  }
  // A game under way is played out by the players who were dealt in; the new seat plays from the
  // next one.
  // The seats are counted in people: one held by a bot is given up as a player arrives, so a full
  // table of bots is never a closed door (services/big2-bot.js).
  const bots = await big2BotIds(tx);
  const people = (await all(tx, 'SELECT user_id FROM big2_room_members WHERE room_id = ?', [roomId]))
    .filter((row) => !bots.includes(Number(row.user_id)));
  if (people.length >= Number(room.seats)) throw badRequest(`စားပွဲ ပြည့်နေပါသည် — အများဆုံး ${room.seats} ဦး`);
  await tx.execute({ sql: 'INSERT INTO big2_room_members(room_id, user_id) VALUES (?, ?)', args: [roomId, userId] });
  await renewBig2Presence(tx, roomId, userId);
  await fillBig2BotSeats(tx, roomId);
  return big2Room(tx, roomId);
}

export async function leaveBig2Room(tx, roomId, userId) {
  const seat = await one(tx, `SELECT m.user_id FROM big2_room_members m JOIN big2_rooms r ON r.id = m.room_id
    WHERE m.room_id = ? AND m.user_id = ? AND r.status = 'open'`, [roomId, userId]);
  if (!seat) throw notFound('Room not found');
  // Walking out of a game that is still being played is allowed: a bot stands in for the seat and
  // plays the hand out, so the table is not stuck and the other players are not left waiting. The
  // game is still this player's — their stake was taken when the cards came out and their win or
  // loss is settled to them at the end (services/big2-game.js).
  const playing = await one(tx, `SELECT g.id FROM big2_games g JOIN big2_game_seats s ON s.game_id = g.id
    WHERE g.room_id = ? AND g.status = 'playing' AND s.user_id = ?`, [roomId, userId]);
  if (playing) await standInForBig2Seat(tx, Number(playing.id), userId);
  await tx.execute({ sql: 'DELETE FROM big2_room_members WHERE room_id = ? AND user_id = ?', args: [roomId, userId] });
  await clearBig2Presence(tx, roomId, userId);
  await fillBig2BotSeats(tx, roomId);
  return { ok: true, stood_in: Boolean(playing) };
}

// Public tables: drop app-killed waiting humans. Mid-hand seats stay so stand-in can finish.
export async function pruneOfflineBig2PublicMembers(tx, now = Date.now()) {
  if (!await one(tx, "SELECT name FROM sqlite_master WHERE type='table' AND name='big2_room_presence'")) return 0;
  const bots = new Set(await big2BotIds(tx));
  const rooms = await all(tx, "SELECT id FROM big2_rooms WHERE kind = 'public' AND status = 'open'");
  let removed = 0;
  for (const room of rooms) {
    const active = await one(tx, `SELECT id FROM big2_games WHERE room_id = ? AND status = 'playing'`, [room.id]);
    const members = await all(tx, 'SELECT user_id FROM big2_room_members WHERE room_id = ?', [room.id]);
    for (const row of members) {
      const userId = Number(row.user_id);
      if (bots.has(userId)) continue;
      if (await hasBig2Presence(tx, room.id, userId, now, BIG2_PRESENCE_TTL_MS)) continue;
      if (active) {
        const inHand = await one(tx, 'SELECT user_id FROM big2_game_seats WHERE game_id = ? AND user_id = ?',
          [active.id, userId]);
        if (inHand) continue;
      }
      await tx.execute({ sql: 'DELETE FROM big2_room_members WHERE room_id = ? AND user_id = ?',
        args: [room.id, userId] });
      await clearBig2Presence(tx, room.id, userId);
      removed += 1;
    }
    await fillBig2BotSeats(tx, room.id);
  }
  return removed;
}

export async function closeBig2Room(tx, roomId, { userId = null, admin = false } = {}) {
  const room = await one(tx, `SELECT id, owner_id, kind FROM big2_rooms WHERE id = ? AND status = 'open'`, [roomId]);
  if (!room) throw notFound('Room not found');
  if (!admin && Number(room.owner_id) !== userId) throw forbidden('ကစားခန်း ဖွင့်ထားသူသာ ပိတ်နိုင်သည်');
  if (!admin && room.kind === 'public') throw forbidden('အများသုံး ကစားခန်းကို admin သာ ပိတ်နိုင်သည်');
  if (await one(tx, `SELECT id FROM big2_games WHERE room_id = ? AND status = 'playing'`, [roomId])) {
    throw badRequest('ကစားနေသော ပွဲ ရှိနေပါသည် — ပွဲပြီးမှ ပိတ်နိုင်ပါမည်');
  }
  await tx.execute({ sql: 'DELETE FROM big2_room_members WHERE room_id = ?', args: [roomId] });
  await tx.execute({ sql: `UPDATE big2_rooms SET status = 'closed', closed_at = datetime('now') WHERE id = ?`, args: [roomId] });
  return { ok: true };
}

// The defaults a player is offered when they open a table of their own, and the ceilings they have
// to stay inside: the app asks for this before it shows the form.
export async function big2RoomTerms(tx) {
  const settings = await big2Settings(tx);
  return {
    per_card: settings.per_card,
    per_card_max: settings.per_card_max,
    base_stake: settings.base_stake,
    base_stake_max: settings.base_stake_max,
    settle_all: settings.settle_all,
    fee_percent: settings.fee_percent,
    turn_seconds: settings.turn_seconds,
    min_players: MIN_PLAYERS,
    max_players: MAX_PLAYERS,
  };
}
