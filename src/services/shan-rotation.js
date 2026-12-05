import { all, one } from '../db.js';

// null means the first banker has not yet been chosen or the room is empty.
export async function nextBanker(client, roomId) {
  const members = await all(client, `SELECT m.user_id FROM shan_room_members m JOIN users u ON u.id = m.user_id
    WHERE m.room_id = ? AND u.status = 'active' ORDER BY m.joined_at, m.user_id`, [roomId]);
  if (!members.length) return null;
  const settings = await one(client, "SELECT value FROM settings WHERE key = 'shan_bot_settings'");
  if (settings && JSON.parse(settings.value).banker_mode === 'bot_only') return { is_bot: true, user_id: null };
  const previous = await one(client, `SELECT banker_is_bot, banker_user_id FROM shan_banker_turns
    WHERE room_id = ? AND status = 'finished' ORDER BY id DESC LIMIT 1`, [roomId]);
  if (!previous) return null;
  const seats = members.map(({ user_id }) => ({ is_bot: false, user_id }));
  if (members.length < 3) seats.push({ is_bot: true, user_id: null });
  const index = seats.findIndex((seat) => previous.banker_is_bot ? seat.is_bot : seat.user_id === previous.banker_user_id);
  return seats[index < 0 ? 0 : (index + 1) % seats.length];
}
