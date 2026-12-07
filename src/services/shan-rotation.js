import { all, one } from '../db.js';
import { isPublicShanRoom, roomBanksByBotOnly } from './shan-room.js';

// null means the first banker has not yet been chosen or the room is empty.
export async function nextBanker(client, roomId) {
  const members = await all(client, `SELECT m.user_id FROM shan_room_members m JOIN users u ON u.id = m.user_id
    WHERE m.room_id = ? AND u.status = 'active' ORDER BY m.joined_at, m.user_id`, [roomId]);
  if (!members.length) return null;
  // The bot takes a chair in the house's own rooms only. In a room a player opened the chair goes
  // round the players in it, however few of them there are (services/shan-room.js).
  const housesOwn = await isPublicShanRoom(client, roomId);
  // Who banks is the room's own setting, picked when the admin opened it (db/migrations/041):
  // Bot တစ်ဦးတည်း ဒိုင် means the bot banks every game here, however many players are in.
  if (housesOwn && await roomBanksByBotOnly(client, roomId)) return { is_bot: true, user_id: null };
  const previous = await one(client, `SELECT banker_is_bot, banker_user_id FROM shan_banker_turns
    WHERE room_id = ? AND status = 'finished' ORDER BY id DESC LIMIT 1`, [roomId]);
  if (!previous) return null;
  const seats = members.map(({ user_id }) => ({ is_bot: false, user_id }));
  if (housesOwn && members.length < 3) seats.push({ is_bot: true, user_id: null });
  const index = seats.findIndex((seat) => previous.banker_is_bot ? seat.is_bot : seat.user_id === previous.banker_user_id);
  return seats[index < 0 ? 0 : (index + 1) % seats.length];
}
