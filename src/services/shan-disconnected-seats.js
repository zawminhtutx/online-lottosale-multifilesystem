import { all, db, one, withTransaction } from '../db.js';
import { notifyUsers } from '../live.js';
import { applyGamePoints } from './game-points.js';
import { hasSharedShanRoomPresence } from './shan-online-presence.js';
import { finishTestBotBanker } from './shan-banker.js';

const graceMs = 15_000;
const keyFor = (roomId, userId) => `shan_absent_seat:${roomId}:${userId}`;

// Rechecks presence, held bets, hand phase and membership inside the same write
// transaction. The caller supplies time for reproducible local testing.
export async function reconcileDisconnectedSeats(now = Date.now()) {
  const members = await all(db, `SELECT m.room_id, m.user_id FROM shan_room_members m
    JOIN shan_rooms r ON r.id = m.room_id AND r.status = 'open'
    WHERE NOT EXISTS (SELECT 1 FROM settings s WHERE s.key IN ('shan_local_bot_player_id', 'shan_local_funded_bot_player_id')
      AND CAST(s.value AS INTEGER) = m.user_id)`);
  for (const { room_id: roomId, user_id: userId } of members) {
    const removed = await withTransaction(async (tx) => {
      const key = keyFor(roomId, userId);
      const room = await one(tx, `SELECT r.owner_id FROM shan_rooms r JOIN shan_room_members m ON m.room_id = r.id
        WHERE r.id = ? AND r.status = 'open' AND m.user_id = ?`, [roomId, userId]);
      if (!room) return false;
      if (await hasSharedShanRoomPresence(tx, userId, roomId, now)) {
        await tx.execute({ sql: 'DELETE FROM settings WHERE key = ?', args: [key] });
        return false;
      }
      const marker = await one(tx, 'SELECT value FROM settings WHERE key = ?', [key]);
      if (!marker) {
        await tx.execute({ sql: 'INSERT INTO settings(key, value) VALUES (?, ?)', args: [key, String(now)] });
        return false;
      }
      const absentSince = Number(marker.value);
      if (!Number.isSafeInteger(absentSince) || now < absentSince || now - absentSince < graceMs) return false;
      const turn = await one(tx, `SELECT id, banker_user_id, banker_is_bot FROM shan_banker_turns
        WHERE room_id = ? AND status = 'active'`, [roomId]);
      // The existing banker takeover owns this lifecycle; never remove its owner
      // until the banker's liabilities and turn have been resolved.
      if (turn && !turn.banker_is_bot && turn.banker_user_id === userId) return false;
      const playing = await one(tx, `SELECT b.id FROM shan_bets b JOIN shan_hands h ON h.id = b.hand_id
        JOIN shan_banker_turns t ON t.id = h.turn_id
        WHERE t.room_id = ? AND b.user_id = ? AND h.status = 'playing' LIMIT 1`, [roomId, userId]);
      if (playing) return false;
      const held = await all(tx, `SELECT b.id, b.reserved, h.status FROM shan_bets b
        JOIN shan_hands h ON h.id = b.hand_id JOIN shan_banker_turns t ON t.id = h.turn_id
        WHERE t.room_id = ? AND b.user_id = ? AND b.status = 'held'`, [roomId, userId]);
      // An active hand retains its seat until settlement, including a player
      // who already stood or was caught. No refund after cards are dealt.
      if (held.some((bet) => bet.status !== 'betting')) return false;
      for (const bet of held) {
        await tx.execute({ sql: `UPDATE shan_bets SET status = 'refunded' WHERE id = ? AND status = 'held'`, args: [bet.id] });
        await applyGamePoints(tx, userId, bet.reserved, 'refund', { note: `Shan disconnected before deal: bet ${bet.id}` });
      }
      await tx.execute({ sql: 'DELETE FROM shan_room_members WHERE room_id = ? AND user_id = ?', args: [roomId, userId] });
      await tx.execute({ sql: 'DELETE FROM settings WHERE key = ?', args: [key] });
      const next = await one(tx, 'SELECT user_id FROM shan_room_members WHERE room_id = ? ORDER BY joined_at, user_id LIMIT 1', [roomId]);
      const publicRoom = await one(tx, `SELECT key FROM settings WHERE key IN ('shan_local_public_room', 'shan_online_public_room') AND value = ? LIMIT 1`, [String(roomId)]);
      if (!next && !publicRoom) {
        if (turn?.banker_is_bot) await finishTestBotBanker(tx, turn.id, { emptyRoom: true });
        await tx.execute({ sql: `UPDATE shan_rooms SET status = 'closed' WHERE id = ?`, args: [roomId] });
        await tx.execute({ sql: `UPDATE shan_invites SET status = 'cancelled' WHERE room_id = ? AND status = 'pending'`, args: [roomId] });
      } else if (next && room.owner_id === userId) {
        await tx.execute({ sql: 'UPDATE shan_rooms SET owner_id = ? WHERE id = ?', args: [next.user_id, roomId] });
      }
      return true;
    });
    if (removed) {
      const recipients = await all(db, 'SELECT user_id FROM shan_room_members WHERE room_id = ?', [roomId]);
      notifyUsers(recipients.map((row) => row.user_id), 'player_left', { room_id: roomId, user_id: userId });
    }
  }
}
