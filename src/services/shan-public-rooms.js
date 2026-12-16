import { all, one } from '../db.js';
import { badRequest, notFound } from '../errors.js';
import { canCoverMinimumBet } from './shan-settlement.js';
import { currentMinimumBetPercent } from './shan-bet-policy.js';
import { currentShanRates, maxShanMultiplier } from './shan-rates.js';
import { ROOM_SEATS, requireRoomSeat, roomBankerBankroll } from './shan-room.js';
import { finishDisconnectedBanker, finishHumanBanker, finishTestBotBanker } from './shan-banker.js';
import { startOnlinePublicBotIfNeeded } from './shan-online-public.js';

// The admin's own rooms: open to everybody, no invitation, no rent (db/migrations/039).
//
//   ရိုးရိုး (normal) — the admin fixes what every banker puts up, so the minimum bet and the size
//                      of the game are the same whoever takes the chair, the house bot included.
//   VIP            — whoever takes the chair names their own bankroll, as in a player's own room.
//
// A player's own room stays private and invitation-only; nothing here touches it.

export const ROOM_TYPES = ['normal', 'vip'];
// Who banks a public room, the admin's choice when they open it (db/migrations/041):
//   rotation — အလှည့်ကျ ဒိုင်: the chair goes round the players, the bot taking it only while there
//              are fewer than three of them;
//   bot_only — Bot တစ်ဦးတည်း ဒိုင်: the house bot banks every game, however many players are in.
export const BANKER_MODES = ['rotation', 'bot_only'];
const nameKey = (roomId) => `shan_room_name:${roomId}`;

async function assertBankrollUsable(tx, bankroll) {
  if (!Number.isSafeInteger(bankroll) || bankroll < 50 || bankroll > 1000000000) throw badRequest('ဒိုင်တည်ငွေ မမှန်ပါ');
  const maxMult = maxShanMultiplier(await currentShanRates(tx));
  if (!canCoverMinimumBet(bankroll, bankroll, await currentMinimumBetPercent(tx), maxMult)) {
    throw badRequest(`ဒိုင်တည်ငွေ သေးလွန်းသည် — အနည်းဆုံးလောင်းကြေး၏ ${maxMult} ဆ ကျော် ဖြစ်ရမည်`);
  }
}

export async function createPublicRoom(tx, { adminId, name, roomType, bankerBankroll, bankerMode = 'rotation' }) {
  if (!ROOM_TYPES.includes(roomType)) throw badRequest('Invalid room type');
  if (!BANKER_MODES.includes(bankerMode)) throw badRequest('Invalid banker mode');
  if (roomType === 'vip' && bankerBankroll != null) throw badRequest('VIP room does not use a fixed banker bankroll');
  if (roomType === 'normal' || bankerBankroll != null) await assertBankrollUsable(tx, bankerBankroll);
  const room = await one(tx, `INSERT INTO shan_rooms(owner_id, kind, room_type, banker_bankroll, banker_mode)
    VALUES (?, 'public', ?, ?, ?) RETURNING id, owner_id, kind, room_type, banker_bankroll, banker_mode, status, created_at`,
    [adminId, roomType, bankerBankroll ?? null, bankerMode]);
  if (name) await tx.execute({ sql: 'INSERT INTO settings(key, value) VALUES (?, ?)', args: [nameKey(room.id), name] });
  return { ...room, name: name ?? null, member_count: 0, seats: ROOM_SEATS };
}

// Renaming, retyping, and changing what the banker puts up — between games only: a turn already
// being played was opened on the figures as they were, and the players saw those.
export async function updatePublicRoom(tx, roomId, { name, roomType, bankerBankroll, bankerMode }) {
  const room = await one(tx, `SELECT id, room_type, banker_bankroll, banker_mode FROM shan_rooms
    WHERE id = ? AND kind = 'public' AND status = 'open'`, [roomId]);
  if (!room) throw notFound('Room not found');
  const type = roomType ?? room.room_type;
  if (!ROOM_TYPES.includes(type)) throw badRequest('Invalid room type');
  if (type === 'vip' && bankerBankroll != null) throw badRequest('VIP room does not use a fixed banker bankroll');
  const mode = bankerMode ?? room.banker_mode;
  if (!BANKER_MODES.includes(mode)) throw badRequest('Invalid banker mode');
  const changesGame = (roomType && roomType !== room.room_type) ||
    (bankerMode && bankerMode !== room.banker_mode) ||
    (bankerBankroll != null && Number(bankerBankroll) !== Number(room.banker_bankroll));
  if (changesGame && await one(tx, `SELECT id FROM shan_banker_turns WHERE room_id = ? AND status = 'active'`, [roomId])) {
    throw badRequest('ကစားနေသော ပွဲ ရှိနေသဖြင့် ယခု ပြောင်းလို့မရပါ — ပွဲပြီးမှ ပြန်စမ်းပါ');
  }
  // A VIP banker always names their own stake, so it must never retain the
  // fixed figure from a room that was previously normal.
  const bankroll = type === 'vip' ? null : (bankerBankroll ?? room.banker_bankroll);
  if (type === 'normal' || bankroll != null) await assertBankrollUsable(tx, Number(bankroll));
  await tx.execute({ sql: 'UPDATE shan_rooms SET room_type = ?, banker_bankroll = ?, banker_mode = ? WHERE id = ?',
    args: [type, bankroll, mode, roomId] });
  if (name !== undefined) {
    if (name) {
      await tx.execute({ sql: `INSERT INTO settings(key, value, updated_at) VALUES (?, ?, datetime('now'))
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, args: [nameKey(roomId), name] });
    } else await tx.execute({ sql: 'DELETE FROM settings WHERE key = ?', args: [nameKey(roomId)] });
  }
  return publicRoom(tx, roomId);
}

const roomRows = `SELECT r.id, r.owner_id, r.kind, r.room_type, r.banker_bankroll, r.banker_mode, r.status, r.created_at,
  (SELECT value FROM settings WHERE key = 'shan_room_name:' || r.id) AS name,
  (SELECT COUNT(*) FROM shan_room_members m WHERE m.room_id = r.id) AS member_count,
  (SELECT t.banker_is_bot FROM shan_banker_turns t WHERE t.room_id = r.id AND t.status = 'active') AS banker_is_bot,
  (SELECT t.remaining_bankroll FROM shan_banker_turns t WHERE t.room_id = r.id AND t.status = 'active') AS remaining_bankroll,
  (SELECT t.hands_played FROM shan_banker_turns t WHERE t.room_id = r.id AND t.status = 'active') AS hands_played
  FROM shan_rooms r`;

const withSeats = (row) => ({ ...row, seats: ROOM_SEATS, seats_left: Math.max(0, ROOM_SEATS - Number(row.member_count)) });

export async function publicRoom(tx, roomId) {
  const row = await one(tx, `${roomRows} WHERE r.id = ? AND r.kind = 'public'`, [roomId]);
  return row ? withSeats({ ...row, banker_bankroll: row.room_type === 'normal'
    ? await roomBankerBankroll(tx, row.id) : null }) : null;
}

// Every public room the admin has open, newest first. The same list the players are offered.
export async function listPublicRooms(tx) {
  const rows = await all(tx, `${roomRows} WHERE r.kind = 'public' AND r.status = 'open' ORDER BY r.id DESC`);
  return Promise.all(rows.map(async (row) => withSeats({ ...row, banker_bankroll: row.room_type === 'normal'
    ? await roomBankerBankroll(tx, row.id) : null })));
}

// Walking in: no invitation, and a hand already being played is watched out, so the walk-in plays
// from the next one. A full table turns them away (requireRoomSeat).
export async function startPublicRoomBot(tx, roomId) {
  const previous = await one(tx, 'SELECT id FROM shan_banker_turns WHERE room_id = ? LIMIT 1', [roomId]);
  return startOnlinePublicBotIfNeeded(tx, roomId, { first: !previous });
}

export async function joinPublicRoom(tx, roomId, userId, { startBot = true } = {}) {
  const room = await one(tx, `SELECT id FROM shan_rooms WHERE id = ? AND kind = 'public' AND status = 'open'`, [roomId]);
  if (!room) throw notFound('Room not found');
  const current = await one(tx, `SELECT h.id FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id
    WHERE t.room_id = ? AND t.status = 'active' AND (h.status = 'playing' OR
      (h.status = 'betting' AND EXISTS (SELECT 1 FROM shan_bets b WHERE b.hand_id = h.id AND b.status = 'held')))
    ORDER BY h.id DESC LIMIT 1`, [roomId]);
  await requireRoomSeat(tx, roomId, userId);
  await tx.execute({ sql: 'INSERT OR IGNORE INTO shan_room_members(room_id, user_id, wait_for_hand_id) VALUES (?, ?, ?)',
    args: [roomId, userId, current?.id ?? null] });
  if (startBot) await startPublicRoomBot(tx, roomId);
  const seat = await one(tx, 'SELECT wait_for_hand_id FROM shan_room_members WHERE room_id = ? AND user_id = ?', [roomId, userId]);
  return { id: roomId, wait_for_next_hand: Boolean(seat?.wait_for_hand_id), wait_for_hand_id: seat?.wait_for_hand_id ?? null };
}

// Shutting one: refused while a hand is being played or a stake is still held, the same rule that
// guards switching the game off. Everyone left in the room is shown out and a bot turn is closed,
// so the house gets its bankroll back.
export async function closePublicRoom(tx, roomId) {
  const room = await one(tx, `SELECT id FROM shan_rooms WHERE id = ? AND kind = 'public' AND status = 'open'`, [roomId]);
  if (!room) throw notFound('Room not found');
  const live = await one(tx, `SELECT h.id FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id
    WHERE t.room_id = ? AND t.status = 'active' AND (h.status = 'playing'
      OR (h.status = 'betting' AND EXISTS (SELECT 1 FROM shan_bets b WHERE b.hand_id = h.id AND b.status = 'held')))
    LIMIT 1`, [roomId]);
  if (live) throw badRequest('ကစားနေသောလက် ရှိနေသဖြင့် ယခု ပိတ်လို့မရပါ — ပြီးဆုံးမှ ပြန်စမ်းပါ');
  const turn = await one(tx, `SELECT id, banker_is_bot FROM shan_banker_turns WHERE room_id = ? AND status = 'active'`, [roomId]);
  if (turn && !turn.banker_is_bot) throw badRequest('လူဒိုင် ကစားနေသဖြင့် ယခု ပိတ်လို့မရပါ');
  await tx.execute({ sql: `UPDATE shan_hands SET status = 'settled', settled_at = datetime('now')
    WHERE status = 'betting' AND turn_id IN (SELECT id FROM shan_banker_turns WHERE room_id = ? AND status = 'active')`, args: [roomId] });
  await tx.execute({ sql: 'DELETE FROM shan_room_members WHERE room_id = ?', args: [roomId] });
  if (turn) await finishTestBotBanker(tx, turn.id, { emptyRoom: true });
  await tx.execute({ sql: `UPDATE shan_rooms SET status = 'closed' WHERE id = ?`, args: [roomId] });
  await tx.execute({ sql: `UPDATE shan_invites SET status = 'cancelled' WHERE room_id = ? AND status = 'pending'`, args: [roomId] });
  await tx.execute({ sql: 'DELETE FROM settings WHERE key = ?', args: [nameKey(roomId)] });
  return { id: roomId };
}

// Admins can manage both player and house tables. Settle a waiting banker before closing, but do
// not interrupt a hand or remove a held wager; their settlement must complete first.
export async function closeAdminShanRoom(tx, roomId) {
  if (!await one(tx, "SELECT id FROM shan_rooms WHERE id=? AND status='open'", [roomId])) throw notFound('Room not found');
  if (await one(tx, `SELECT h.id FROM shan_hands h JOIN shan_banker_turns t ON t.id=h.turn_id
    WHERE t.room_id=? AND t.status='active' AND (h.status='playing' OR EXISTS
      (SELECT 1 FROM shan_bets b WHERE b.hand_id=h.id AND b.status='held')) LIMIT 1`, [roomId])) {
    throw badRequest('လက်ရှိကစားပွဲနှင့် ငွေရှင်းခြင်း ပြီးဆုံးမှ အခန်းပိတ်နိုင်ပါမည်');
  }
  const turn = await one(tx, "SELECT id, banker_is_bot, banker_taken_over FROM shan_banker_turns WHERE room_id=? AND status='active'", [roomId]);
  if (turn) {
    await tx.execute({ sql: "UPDATE shan_hands SET status='settled',settled_at=datetime('now') WHERE turn_id=? AND status='betting'", args: [turn.id] });
    await tx.execute({ sql: 'DELETE FROM shan_room_members WHERE room_id=?', args: [roomId] });
    if (turn.banker_is_bot) await finishTestBotBanker(tx, Number(turn.id), { emptyRoom: true });
    else if (turn.banker_taken_over) await finishDisconnectedBanker(tx, Number(turn.id));
    else await finishHumanBanker(tx, Number(turn.id), { force: true });
  } else await tx.execute({ sql: 'DELETE FROM shan_room_members WHERE room_id=?', args: [roomId] });
  await tx.execute({ sql: "UPDATE shan_rooms SET status='closed' WHERE id=?", args: [roomId] });
  await tx.execute({ sql: "UPDATE shan_invites SET status='cancelled' WHERE room_id=? AND status='pending'", args: [roomId] });
  return { id: roomId, closed: true };
}
