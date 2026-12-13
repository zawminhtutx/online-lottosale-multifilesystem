import { all, one } from '../db.js';
import { badRequest } from '../errors.js';
import { applyGamePoints, gamePointBalance } from './game-points.js';
import { moveShanHouseFunds } from './shan-house-wallet.js';
import { autoArrange } from './boogyi-hands.js';

const BOT_SETTING = (index) => `boogyi_bot_player_id_${index}`;
// Only one house bot: seats (e.g. 6) are for real players; the bot sits only as ဒိုင်
// when a lone human is at a public table.
const MAX_BOTS = 1;

export async function boogyiBotIds(tx) {
  const ids = [];
  for (let index = 1; index <= MAX_BOTS; index += 1) {
    const stored = await one(tx, 'SELECT value FROM settings WHERE key = ?', [BOT_SETTING(index)]);
    if (stored) {
      ids.push(Number(stored.value));
      continue;
    }
    const bot = await one(tx, `INSERT INTO users(username, password_hash, role, name, balance)
      VALUES (?, '!', 'user', ?, 0) RETURNING id`, [`boogyi_bot_${index}_${Date.now()}`, `Bot ${index}`]);
    await tx.execute({ sql: 'INSERT INTO settings(key, value) VALUES (?, ?)', args: [BOT_SETTING(index), String(bot.id)] });
    ids.push(Number(bot.id));
  }
  // Legacy installs may still have bot_2…bot_5 keys — treat them as bots so they get evicted.
  for (let index = 2; index <= 5; index += 1) {
    const stored = await one(tx, 'SELECT value FROM settings WHERE key = ?', [BOT_SETTING(index)]);
    if (stored) ids.push(Number(stored.value));
  }
  return [...new Set(ids)];
}

export const isBoogyiBot = async (tx, userId) => (await boogyiBotIds(tx)).includes(Number(userId));

// Public tables: 1 real player → exactly one bot (ဒိုင်); 2+ real players → all bots leave.
// Seat count is the max for humans joining, not a target to fill with bots.
export async function fillBoogyiBotSeats(tx, roomId) {
  const room = await one(tx, `SELECT id, seats, kind FROM boogyi_rooms WHERE id = ? AND status = 'open'`, [roomId]);
  if (!room || room.kind !== 'public') return 0;
  const active = await one(tx, `SELECT id FROM boogyi_games WHERE room_id = ? AND status IN
    ('banker_ask', 'betting', 'arranging', 'showdown')`, [roomId]);
  const bots = await boogyiBotIds(tx);
  const seated = (await all(tx, 'SELECT user_id FROM boogyi_room_members WHERE room_id = ? ORDER BY joined_at, user_id', [roomId]))
    .map((row) => Number(row.user_id));
  const people = seated.filter((userId) => !bots.includes(userId));
  const sitting = seated.filter((userId) => bots.includes(userId));
  const wanted = people.length === 1 ? 1 : 0;
  for (const bot of sitting.slice(wanted)) {
    await tx.execute({ sql: 'DELETE FROM boogyi_room_members WHERE room_id = ? AND user_id = ?', args: [roomId, bot] });
  }
  if (active) return Math.min(sitting.length, wanted);
  let count = Math.min(sitting.length, wanted);
  for (const bot of bots) {
    if (count >= wanted) break;
    if (sitting.includes(bot)) continue;
    await tx.execute({ sql: 'INSERT OR IGNORE INTO boogyi_room_members(room_id, user_id) VALUES (?, ?)', args: [roomId, bot] });
    count += 1;
  }
  return count;
}

export async function fundBoogyiBot(tx, { gameId, userId, amount }) {
  if (!amount) return;
  const held = await gamePointBalance(tx, userId);
  const needed = amount - held;
  if (needed <= 0) return;
  const moved = await moveShanHouseFunds(tx, {
    requestId: `boogyi_bot_hold_${gameId}_user_${userId}`,
    type: 'bankroll_hold',
    amount: needed,
    note: `ဘူကြီး game ${gameId}: bot ${userId} hold`,
  });
  if (!moved) throw badRequest('House wallet မပါဝင်သဖြင့် bot ကစားမရပါ — ရှမ်းကိုးမီး House wallet ကို ဖွင့်ပါ');
  await applyGamePoints(tx, userId, needed, 'deposit', { note: `ဘူကြီး game ${gameId}: house stake for bot` });
}

export async function returnBoogyiBot(tx, { gameId, userId }) {
  const balance = await gamePointBalance(tx, userId);
  if (balance <= 0) return 0;
  await applyGamePoints(tx, userId, -balance, 'refund', { note: `ဘူကြီး game ${gameId}: bot returns the house stake` });
  await moveShanHouseFunds(tx, {
    requestId: `boogyi_bot_return_${gameId}_user_${userId}`,
    type: 'bankroll_return',
    amount: balance,
    note: `ဘူကြီး game ${gameId}: bot ${userId} returns`,
  });
  return balance;
}

export function arrangeBoogyiHand(cards, rates) {
  return autoArrange(cards, rates);
}
