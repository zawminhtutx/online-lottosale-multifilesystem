import { one } from '../db.js';
import { nextBanker } from './shan-rotation.js';
import { startFundedBotBanker } from './shan-banker.js';
import { openNextHand } from './shan-hands.js';
import { dealHand } from './shan-deal.js';
import { advanceBotIfReady } from './shan-bot-turn.js';
import { isPublicShanRoom, requireRoomSeat, roomBankerBankroll, roomBanksByBotOnly } from './shan-room.js';

export async function onlineShanEnabled(tx) {
  const enabled = await one(tx, "SELECT value FROM settings WHERE key = 'shan_online_game_enabled'");
  if (enabled?.value !== '1' && process.env.SHAN_ONLINE_GAME !== '1') return false;
  const version = await one(tx, "SELECT value FROM settings WHERE key = 'schema_version'");
  return Number(version?.value) >= 35 && Boolean(await one(tx, "SELECT key FROM settings WHERE key = 'shan_house_ledger_enabled' AND value = '1'")) &&
    Boolean(await one(tx, "SELECT key FROM settings WHERE key = 'game_points_enabled' AND value = '1'"));
}

export async function isOnlinePublicRoom(tx, roomId) {
  if (!await onlineShanEnabled(tx)) return false;
  return Boolean(await one(tx, "SELECT key FROM settings WHERE key = 'shan_online_public_room' AND value = ?", [String(roomId)]));
}

// These transaction-owned primitives are not exposed by an online route yet.
// Online recovery and presence must be completed before that route is enabled.
// seatPassed: the player the rotation offered the seat to let their time run out, so the house banks
// this game instead and the rotation carries on past them (shan-local-clock.js). A table of three or
// more usually banks itself, but not when nobody will take the chair — that would hold the room.
export async function startOnlinePublicBotIfNeeded(tx, roomId, { first = false, seatPassed = false } = {}) {
  // The house bot banks the house's own rooms. A room a player opened is theirs: the one who opened
  // it takes the chair with their own stake, and nobody waits for a bot (services/shan-room.js).
  if (!await isPublicShanRoom(tx, roomId)) return null;
  if (await one(tx, "SELECT id FROM shan_banker_turns WHERE room_id = ? AND status = 'active'", [roomId])) return null;
  const next = await nextBanker(tx, roomId);
  if (next && !next.is_bot && !seatPassed) return null;
  if (!first && !next) return null;
  const room = await one(tx, `SELECT owner_id FROM shan_rooms WHERE id = ? AND status = 'open'
    AND (expires_at IS NULL OR expires_at > datetime('now'))`, [roomId]);
  if (!room) return null;
  const members = await one(tx, 'SELECT COUNT(*) AS n FROM shan_room_members WHERE room_id = ?', [roomId]);
  const settings = await one(tx, "SELECT value FROM settings WHERE key = 'shan_bot_settings'");
  if (Number(members.n) === 0) return null;
  // Three players or more is a table of its own, so the bot stands aside — unless this room is the
  // admin's Bot တစ်ဦးတည်း ဒိုင် room, where the bot banks every game (db/migrations/041).
  if (!seatPassed && Number(members.n) >= 3 && !await roomBanksByBotOnly(tx, roomId)) return null;
  const bankroll = (await roomBankerBankroll(tx, roomId)) ?? (settings ? JSON.parse(settings.value).bankroll : 50);
  const wallet = await one(tx, 'SELECT balance FROM shan_house_wallet WHERE id = 1');
  if (!wallet || wallet.balance < bankroll) return null;
  const turn = await startFundedBotBanker(tx, { roomId, userId: room.owner_id, seatPassed });
  const hand = await openNextHand(tx, turn.id);
  return { turnId: turn.id, handId: hand.id };
}

export async function joinOnlinePublicRoom(tx, userId) {
  const setting = await one(tx, "SELECT value FROM settings WHERE key = 'shan_online_public_room'");
  let room = setting && await one(tx, "SELECT id, owner_id FROM shan_rooms WHERE id = ? AND status = 'open'", [Number(setting.value)]);
  if (!room) {
    // The one room the game opens by itself is a public room too, of the VIP kind: whoever takes
    // the chair names their own bankroll, as it always has (services/shan-public-rooms.js).
    room = await one(tx, `INSERT INTO shan_rooms(owner_id, kind, room_type) VALUES (?, 'public', 'vip')
      RETURNING id, owner_id`, [userId]);
    await tx.execute({ sql: `INSERT INTO settings(key, value, updated_at) VALUES ('shan_online_public_room', ?, datetime('now'))
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, args: [String(room.id)] });
  }
  const count = await one(tx, 'SELECT COUNT(*) AS n FROM shan_room_members WHERE room_id = ?', [room.id]);
  if (Number(count.n) === 0) await tx.execute({ sql: 'UPDATE shan_rooms SET owner_id = ? WHERE id = ?', args: [userId, room.id] });
  const current = await one(tx, `SELECT h.id FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id
    WHERE t.room_id = ? AND t.status = 'active' AND (h.status = 'playing' OR
      (h.status = 'betting' AND EXISTS (SELECT 1 FROM shan_bets b WHERE b.hand_id = h.id AND b.status = 'held')))
    ORDER BY h.id DESC LIMIT 1`, [room.id]);
  await requireRoomSeat(tx, room.id, userId);
  await tx.execute({ sql: 'INSERT OR IGNORE INTO shan_room_members(room_id, user_id, wait_for_hand_id) VALUES (?, ?, ?)', args: [room.id, userId, current?.id ?? null] });
  const previous = await one(tx, 'SELECT id FROM shan_banker_turns WHERE room_id = ? LIMIT 1', [room.id]);
  await startOnlinePublicBotIfNeeded(tx, room.id, { first: !previous });
  // The seat is taken straight away; a hand already in play is watched out and
  // the next one is the joiner's, so the client can say so on entry.
  const seat = await one(tx, 'SELECT wait_for_hand_id FROM shan_room_members WHERE room_id = ? AND user_id = ?', [room.id, userId]);
  return { id: room.id, wait_for_next_hand: Boolean(seat?.wait_for_hand_id), wait_for_hand_id: seat?.wait_for_hand_id ?? null };
}

export async function advanceOnlineSoloBotAfterBet(tx, handId) {
  const hand = await one(tx, `SELECT h.status, t.room_id, t.banker_is_bot,
    (SELECT COUNT(*) FROM shan_room_members WHERE room_id = t.room_id) AS people
    FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id
    WHERE h.id = ? AND t.status = 'active'`, [handId]);
  if (!hand || hand.status !== 'betting' || !hand.banker_is_bot || Number(hand.people) !== 1) return false;
  await dealHand(tx, handId);
  await advanceBotIfReady(tx, handId);
  return true;
}
