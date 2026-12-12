import { all, one } from '../../db.js';
import { badRequest } from '../../errors.js';
import { applyGamePoints, gamePointBalance } from '../../services/game-points.js';
import { moveShanHouseFunds } from '../../services/shan-house-wallet.js';
import { rummyBotCount } from './bot-policy.js';

const prefix = roomId => `rummy_bot_${roomId}_`;

export async function rummyBotIds(tx, roomId) {
  const rows = await all(tx, 'SELECT value FROM settings WHERE key GLOB ? ORDER BY key', [`${prefix(roomId)}*`]);
  return rows.map(row => Number(row.value));
}

export async function fillRummyBotSeats(tx, roomId) {
  const room = await one(tx, "SELECT id,kind,seats FROM myanmar_rummy_rooms WHERE id=? AND status='open'", [roomId]);
  if (!room || room.kind !== 'public') return;
  if (await one(tx, "SELECT id FROM myanmar_rummy_rounds WHERE room_id=? AND phase IN ('turn_draw','turn_discard','scoring_pending','needs_resolution')", [roomId])) return;
  if (Number(room.seats) < 4) {
    await tx.execute({ sql: 'UPDATE myanmar_rummy_rooms SET seats=4 WHERE id=?', args: [roomId] });
    room.seats = 4;
  }
  let bots = await rummyBotIds(tx, roomId);
  const members = (await all(tx, 'SELECT user_id FROM myanmar_rummy_members WHERE room_id=? ORDER BY joined_at,user_id', [roomId])).map(x => Number(x.user_id));
  const humans = members.filter(id => !bots.includes(id));
  const seated = members.filter(id => bots.includes(id));
  const wanted = rummyBotCount({ humans: humans.length, seats: Number(room.seats), isPublic: true });
  for (let i = bots.length; i < wanted; i++) {
    const key = `${prefix(roomId)}${i + 1}`;
    const bot = await one(tx, "INSERT INTO users(username,password_hash,role,name,balance) VALUES (?, '!', 'user', ?, 0) RETURNING id", [`rummy_bot_${roomId}_${i + 1}`, `Bot ${i + 1}`]);
    await tx.execute({ sql: 'INSERT INTO settings(key,value) VALUES (?,?)', args: [key, String(bot.id)] });
    bots.push(Number(bot.id));
  }
  for (const id of seated.filter(id => !bots.slice(0, wanted).includes(id))) {
    await tx.execute({ sql: 'DELETE FROM myanmar_rummy_members WHERE room_id=? AND user_id=?', args: [roomId, id] });
  }
  for (const id of bots.slice(0, wanted)) await tx.execute({ sql: 'INSERT OR IGNORE INTO myanmar_rummy_members(room_id,user_id) VALUES (?,?)', args: [roomId, id] });
}

export async function fundRummyBot(tx, roundId, userId, amount) {
  if (amount <= 0) return;
  if (!await one(tx, "SELECT key FROM settings WHERE key='shan_house_ledger_enabled' AND value='1'")) throw badRequest('House wallet မဖွင့်ရသေးပါ');
  const balance = await gamePointBalance(tx, userId);
  if (balance !== 0) throw new Error('rummy_bot_balance_not_empty');
  await moveShanHouseFunds(tx, { requestId: `rummy_bot_hold_${roundId}_${userId}`, type: 'bankroll_hold', amount, note: `Rummy round ${roundId} bot ${userId}` });
  await applyGamePoints(tx, userId, amount, 'deposit', { requestId: `rummy_bot_fund_${roundId}_${userId}`, note: `Rummy round ${roundId} bot funding` });
}

export async function returnRummyBot(tx, roundId, userId) {
  const amount = await gamePointBalance(tx, userId);
  if (!amount) return;
  await applyGamePoints(tx, userId, -amount, 'refund', { requestId: `rummy_bot_refund_${roundId}_${userId}`, note: `Rummy round ${roundId} bot return` });
  await moveShanHouseFunds(tx, { requestId: `rummy_bot_return_${roundId}_${userId}`, type: 'bankroll_return', amount, note: `Rummy round ${roundId} bot ${userId}` });
}
