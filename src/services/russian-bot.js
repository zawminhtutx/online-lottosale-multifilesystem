import { all, one } from '../db.js';
import { badRequest } from '../errors.js';
import { applyGamePoints, gamePointBalance } from './game-points.js';
import { moveShanHouseFunds } from './shan-house-wallet.js';
import { CARDS_PER_HAND, descending } from './russian-cards.js';
import { compareTiers, evaluateTier } from './russian-hands.js';

// The house's players at a ရာရှင် table, and the arranger they use.
//
// A table of two to four cannot be played alone, so the house's own tables are kept filled: a
// player walking into one can start a game at once, and each bot gives its seat up as the next
// player arrives. A room a player opened has no bots in it at all — the chair there is the
// players' own. This is the same arrangement both other games use (services/big2-bot.js).
//
// A bot is the house: what it puts into a game comes out of the house wallet and whatever it has at
// the end goes back there, so the house wins and loses exactly what its bots win and lose. Its
// wallet is left at nought between games, which is what makes that easy to check — the same
// arrangement ဘစ်ဂျူး uses (services/big2-bot.js). A table played for nothing needs no funding at
// all, and most of the house's own practice tables are.

const BOT_SETTING = (index) => `russian_bot_player_id_${index}`;
const MAX_BOTS = 3; // a four-seat table with one player at it

// The bot accounts, made the first time they are needed. They are users so that every path in the
// game works on them unchanged; they cannot log in — no password hash will match '!'.
export async function russianBotIds(tx) {
  const ids = [];
  for (let index = 1; index <= MAX_BOTS; index += 1) {
    const stored = await one(tx, 'SELECT value FROM settings WHERE key = ?', [BOT_SETTING(index)]);
    if (stored) { ids.push(Number(stored.value)); continue; }
    const bot = await one(tx, `INSERT INTO users(username, password_hash, role, name, balance)
      VALUES (?, '!', 'user', ?, 0) RETURNING id`, [`russian_bot_${index}_${Date.now()}`, `Bot ${index}`]);
    await tx.execute({ sql: 'INSERT INTO settings(key, value) VALUES (?, ?)', args: [BOT_SETTING(index), String(bot.id)] });
    ids.push(Number(bot.id));
  }
  return ids;
}

export const isRussianBot = async (tx, userId) => (await russianBotIds(tx)).includes(Number(userId));

// A bot helps only when exactly one real player is seated. Once another real player arrives, bots
// sit out; a hand already dealt continues with its original seats until it settles.
export async function fillRussianBotSeats(tx, roomId) {
  const room = await one(tx, `SELECT id, kind, seats FROM russian_rooms
    WHERE id = ? AND status = 'open'`, [roomId]);
  if (!room) return 0;
  const gameInProgress = await one(tx,
    `SELECT id FROM russian_games WHERE room_id = ? AND status IN ('arranging', 'showdown')`, [roomId]);
  const bots = await russianBotIds(tx);
  const seated = (await all(tx, 'SELECT user_id FROM russian_room_members WHERE room_id = ? ORDER BY joined_at, user_id', [roomId]))
    .map((row) => Number(row.user_id));
  const people = seated.filter((userId) => !bots.includes(userId));
  const sitting = seated.filter((userId) => bots.includes(userId));
  // Only the house's public tables are padded with bots. Private tables wait for real players.
  const wanted = room.kind === 'public' ? Math.min(Math.max(0, Number(room.seats) - people.length), MAX_BOTS) : 0;
  // One seat too many: the bots that have to go are the last to have sat down.
  for (const bot of sitting.slice(wanted)) {
    await tx.execute({ sql: 'DELETE FROM russian_room_members WHERE room_id = ? AND user_id = ?', args: [roomId, bot] });
  }
  // A bot's already dealt hand remains in the in-flight game state. Do not add a bot seat mid-hand.
  if (gameInProgress) return Math.min(sitting.length, wanted);
  let count = Math.min(sitting.length, wanted);
  for (const bot of bots) {
    if (count >= wanted) break;
    if (sitting.includes(bot)) continue;
    await tx.execute({ sql: 'INSERT OR IGNORE INTO russian_room_members(room_id, user_id) VALUES (?, ?)', args: [roomId, bot] });
    count += 1;
  }
  return count;
}

// A bot's hold for one game comes out of the house wallet and lands in the bot's own wallet, from
// where the game takes it like anybody else's (services/russian-game.js).
export async function fundRussianBot(tx, { gameId, userId, amount }) {
  if (!amount) return;
  const held = await gamePointBalance(tx, userId);
  const needed = amount - held;
  if (needed <= 0) return;
  const moved = await moveShanHouseFunds(tx, { requestId: `russian_bot_hold_${gameId}_user_${userId}`,
    type: 'bankroll_hold', amount: needed, note: `ရာရှင် game ${gameId}: bot ${userId} hold` });
  if (!moved) throw badRequest('House wallet မပာဝင်သဖြင့် bot ကစားမရပာ — ရှမ်းကိုးမီး House wallet ကို ဖွင့်ပာ');
  await applyGamePoints(tx, userId, needed, 'deposit', { note: `ရာရှင် game ${gameId}: house stake for bot` });
}

// And whatever the bot is left holding when the game settles goes back to the house.
export async function returnRussianBot(tx, { gameId, userId }) {
  const balance = await gamePointBalance(tx, userId);
  if (balance <= 0) return 0;
  await applyGamePoints(tx, userId, -balance, 'refund', { note: `ရာရှင် game ${gameId}: bot returns the house stake` });
  await moveShanHouseFunds(tx, { requestId: `russian_bot_return_${gameId}_user_${userId}`,
    type: 'bankroll_return', amount: balance, note: `ရာရှင် game ${gameId}: bot ${userId} returns` });
  return balance;
}

// ---------------------------------------------------------------- the arranger

// Every way of choosing `k` of `n`, as a list of index arrays. Built once per size and reused.
function combinations(n, k) {
  const out = [];
  const pick = new Array(k);
  (function walk(start, depth) {
    if (depth === k) { out.push([...pick]); return; }
    for (let i = start; i <= n - (k - depth); i += 1) { pick[depth] = i; walk(i + 1, depth + 1); }
  })(0, 0);
  return out;
}

const FIVE_OF_13 = combinations(13, 5);   // 1,287
const FIVE_OF_8 = combinations(8, 5);     //    56
const maskOf = (indices) => indices.reduce((mask, at) => mask | (1 << at), 0);

// How much a hand is worth to the arranger: its kind first, then the cards that decide it. Not a
// price, just an ordering, so two arrangements can be compared.
const strength = (hand) => hand.key.reduce((total, value, at) => total + value * (at === 0 ? 1000 : 1 / (at * 20)), 0);

// Arranges thirteen cards into three hands that do not foul.
//
// A thirteen-card hand has exactly C(13,5) x C(8,5) = 72,072 splits, which is small enough to look
// at every single one of them — so this needs no heuristic search and simply chooses the best legal
// arrangement there is.
//
// What makes that cheap is that the bottom and the middle are both five cards out of the SAME
// thirteen, and there are only C(13,5) = 1,287 of those; the top is whatever is left, and there are
// only C(13,3) = 286 of them. So every hand either tier can hold is read once, up front, and the
// 72,072 splits are then 72,072 array lookups rather than 144,000 hand readings. Measured at about
// 24 ms a hand on an ordinary laptop, against about 210 ms reading each split as it came — so three
// bots arranging cost well under a tenth of a second between them.
//
// The same function does three jobs, which is why it is worth keeping good: the house's own bots
// arrange with it, a seat that never finished is arranged by it at the lock, and the ဖဲစီပေး button
// offers its answer to a player who asks (services/russian-game.js).
//
// `prefer` decides what "best" means. 'top' makes the top hand as strong as the arrangement can
// legally carry, which is the standard advice at this game — the top is only three cards and is
// most often what decides a comparison.
export function arrangeRussianHand(hand, { wheel = 'second_highest', prefer = 'top' } = {}) {
  if (!Array.isArray(hand) || hand.length !== CARDS_PER_HAND) throw new RangeError('A ရာရှင် hand is thirteen cards');
  const cards = descending(hand);
  const weights = prefer === 'top' ? [3, 2, 1] : [1, 2, 3];

  // Every five-card hand this hand can make, read once, by the cards it is made of.
  const fives = new Map();
  for (const indices of FIVE_OF_13) {
    const picked = indices.map((at) => cards[at]);
    const read = evaluateTier(picked, { wheel });
    fives.set(maskOf(indices), { cards: picked, read, strength: strength(read) });
  }
  // And every three-card hand, which is whatever two five-card hands leave behind.
  const threes = new Map();
  for (const indices of combinations(13, 3)) {
    const picked = indices.map((at) => cards[at]);
    const read = evaluateTier(picked, { wheel });
    threes.set(maskOf(indices), { cards: picked, read, strength: strength(read) });
  }

  let best = null;
  for (const bottomAt of FIVE_OF_13) {
    const bottomMask = maskOf(bottomAt);
    const bottom = fives.get(bottomMask);
    // The eight cards the bottom did not take, in order, so a middle can be chosen out of them.
    const rest = [];
    for (let at = 0; at < 13; at += 1) if (!(bottomMask & (1 << at))) rest.push(at);
    for (const pickAt of FIVE_OF_8) {
      const middleMask = maskOf(pickAt.map((at) => rest[at]));
      const middle = fives.get(middleMask);
      if (compareTiers(middle.read, bottom.read) > 0) continue;   // the middle may not beat the bottom
      const top = threes.get(((1 << 13) - 1) & ~bottomMask & ~middleMask);
      if (compareTiers(top.read, middle.read) > 0) continue;      // nor the top the middle
      const score = top.strength * weights[0] + middle.strength * weights[1] + bottom.strength * weights[2];
      if (!best || score > best.score) best = { score, top, middle, bottom };
    }
  }
  // Every thirteen cards can be arranged legally. Putting the hand in rank order and cutting it
  // 3 / 5 / 5 is not always legal (test/russian-hands.test.js), but somewhere among 72,072 splits
  // one always is. Reaching here with nothing would mean the reader and this loop disagree, which
  // is a bug and not a hand.
  if (!best) throw new Error('No legal arrangement found for a thirteen-card hand');
  return {
    top: best.top.cards,
    middle: best.middle.cards,
    bottom: best.bottom.cards,
    kinds: [best.top.read.category, best.middle.read.category, best.bottom.read.category],
  };
}
