import { all, one } from '../db.js';
import { finishTestBotBanker } from './shan-banker.js';

// A hand takes bets for the time the admin set (shan_bet_seconds). A player who has not staked by
// then simply sits the hand out — the deal only seats held bets. But a table of one player and the
// bot has no game at all if that player stakes nothing: the game is stopped there and the player is
// shown the door, so the bot is not left dealing to an empty chair. Coming back into the room is
// what earns another game.
//
// A table with other players who did stake is never touched: those seats are skipped, not emptied.
// Everything is rechecked inside the caller's write transaction, so a bet landing in the same
// second keeps the seat.
//
// Nor is a room touched while somebody it has asked has yet to answer. Opening a room in order to
// invite a friend is the whole point of a private room, and asking takes longer than the betting
// window: the owner is waiting on an answer, not idling. This used to cancel their own room out
// from under them, and the invitation with it, about thirty seconds after they sent it.

// The bot player accounts are members like any other; they never hold a seat of their own here.
const botPlayerIds = async (tx) => new Set((await all(tx,
  "SELECT value FROM settings WHERE key IN ('shan_local_bot_player_id', 'shan_local_funded_bot_player_id')"))
  .map((row) => Number(row.value)));

// Returns the user who was removed, or null when the table is left as it is.
export async function kickIdleLoneBettor(tx, { handId }) {
  const hand = await one(tx, `SELECT h.id, t.id AS turn_id, t.room_id, t.banker_is_bot, t.banker_user_id
    FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id
    JOIN shan_rooms r ON r.id = t.room_id AND r.status = 'open'
    WHERE h.id = ? AND h.status = 'betting' AND t.status = 'active'`, [handId]);
  if (!hand || !hand.banker_is_bot) return null;
  // Any stake at all, on this hand or one still being played, means the game is alive: leave it.
  if (await one(tx, `SELECT b.id FROM shan_bets b WHERE b.hand_id = ? AND b.status = 'held' LIMIT 1`, [handId])) return null;
  if (await one(tx, `SELECT h.id FROM shan_hands h WHERE h.turn_id = ? AND h.status = 'playing' LIMIT 1`, [hand.turn_id])) return null;
  // Somebody has been asked to the table and has not answered: the room waits for them.
  if (await one(tx, `SELECT id FROM shan_invites WHERE room_id = ? AND status = 'pending' LIMIT 1`, [hand.room_id])) return null;

  const bots = await botPlayerIds(tx);
  const members = (await all(tx, 'SELECT user_id FROM shan_room_members WHERE room_id = ?', [hand.room_id]))
    .map((row) => Number(row.user_id))
    .filter((userId) => !bots.has(userId));
  if (members.length !== 1) return null; // only a lone player is shown the door
  const [userId] = members;

  await tx.execute({ sql: 'DELETE FROM shan_room_members WHERE room_id = ? AND user_id = ?', args: [hand.room_id, userId] });
  await tx.execute({ sql: 'DELETE FROM settings WHERE key = ?', args: [`shan_absent_seat:${hand.room_id}:${userId}`] });
  // The game stops with them: the bot's turn is closed and its own empty hand settled away, so the
  // next player to come in starts a fresh game (shan-local-clock.js opens it).
  if (!(await one(tx, 'SELECT user_id FROM shan_room_members WHERE room_id = ? LIMIT 1', [hand.room_id]))) {
    await finishTestBotBanker(tx, hand.turn_id, { emptyRoom: true });
    // Public either way it can be: a room the admin opened (kind) or the one the game opens by
    // itself when the first player walks in (the setting). Reading only the setting once left an
    // admin's room to be closed here, which would have taken it out of the lobby for good.
    const publicRoom = await one(tx, `SELECT r.id FROM shan_rooms r WHERE r.id = ? AND (r.kind = 'public'
      OR EXISTS (SELECT 1 FROM settings s WHERE s.key IN ('shan_local_public_room', 'shan_online_public_room')
        AND s.value = CAST(r.id AS TEXT)))`, [hand.room_id]);
    // A private room is done once it is empty; a public room stays open for whoever comes next.
    if (!publicRoom) {
      await tx.execute({ sql: `UPDATE shan_rooms SET status = 'closed' WHERE id = ?`, args: [hand.room_id] });
      await tx.execute({ sql: `UPDATE shan_invites SET status = 'cancelled' WHERE room_id = ? AND status = 'pending'`, args: [hand.room_id] });
    }
  }
  return { userId, roomId: hand.room_id };
}
