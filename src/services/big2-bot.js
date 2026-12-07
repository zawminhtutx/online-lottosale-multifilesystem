import { all, one } from '../db.js';
import { badRequest } from '../errors.js';
import { applyGamePoints, gamePointBalance } from './game-points.js';
import { moveShanHouseFunds } from './shan-house-wallet.js';
import { ascending, beats, cardValue, FIVE_CARD_KINDS, readPlay, sameCard } from './big2-cards.js';

// The house's players at a Big 2 table. A table of two to four cannot be played alone, so the
// house's own tables are kept filled: a player walking into one finds the seats taken by bots and
// can start a game at once, and each bot gives its seat up as the next player arrives — at a full
// table of people there are none left (docs/big2-rules.md).
//
// A bot is the house: what it puts into a game comes out of the house wallet and whatever it has
// at the end goes back there, so the house wins and loses what its bots win and lose. Its wallet
// is left at nought between games, which is what makes that easy to check.
//
// A room a player opened has no bots in it at all. The chair there is the players' own.

const BOT_SETTING = (index) => `big2_bot_player_id_${index}`;
const MAX_BOTS = 3; // a four-seat table with one player at it

// The bot accounts, made the first time they are needed. They are users so that every wallet and
// settlement path works on them unchanged; they cannot log in — no password hash will match '!'.
export async function big2BotIds(tx) {
  const ids = [];
  for (let index = 1; index <= MAX_BOTS; index += 1) {
    const stored = await one(tx, 'SELECT value FROM settings WHERE key = ?', [BOT_SETTING(index)]);
    if (stored) {
      ids.push(Number(stored.value));
      continue;
    }
    const bot = await one(tx, `INSERT INTO users(username, password_hash, role, name, balance)
      VALUES (?, '!', 'user', ?, 0) RETURNING id`, [`big2_bot_${index}_${Date.now()}`, `Bot ${index}`]);
    await tx.execute({ sql: 'INSERT INTO settings(key, value) VALUES (?, ?)', args: [BOT_SETTING(index), String(bot.id)] });
    ids.push(Number(bot.id));
  }
  return ids;
}

export const isBig2Bot = async (tx, userId) => (await big2BotIds(tx)).includes(Number(userId));

// Keeps a public table filled. Bots take the seats nobody is sitting in, and give them up as
// players arrive; a game being played is left alone, because its seats were dealt in. Returns how
// many bots are at the table afterwards.
export async function fillBig2BotSeats(tx, roomId) {
  const room = await one(tx, `SELECT id, seats FROM big2_rooms WHERE id = ? AND status = 'open' AND kind = 'public'`, [roomId]);
  if (!room) return 0;
  if (await one(tx, `SELECT id FROM big2_games WHERE room_id = ? AND status = 'playing'`, [roomId])) return 0;
  const bots = await big2BotIds(tx);
  const seated = (await all(tx, 'SELECT user_id FROM big2_room_members WHERE room_id = ? ORDER BY joined_at, user_id', [roomId]))
    .map((row) => Number(row.user_id));
  const people = seated.filter((userId) => !bots.includes(userId));
  const sitting = seated.filter((userId) => bots.includes(userId));
  const wanted = Math.max(0, Math.min(Number(room.seats), MAX_BOTS + 1) - people.length);
  // One seat too many: the bots that have to go are the last to have sat down.
  for (const bot of sitting.slice(wanted)) {
    await tx.execute({ sql: 'DELETE FROM big2_room_members WHERE room_id = ? AND user_id = ?', args: [roomId, bot] });
  }
  let count = Math.min(sitting.length, wanted);
  for (const bot of bots) {
    if (count >= wanted) break;
    if (sitting.includes(bot)) continue;
    await tx.execute({ sql: 'INSERT OR IGNORE INTO big2_room_members(room_id, user_id) VALUES (?, ?)', args: [roomId, bot] });
    count += 1;
  }
  return count;
}

// A bot's stake for one game comes out of the house wallet and lands in the bot's own wallet, from
// where the game takes it like anybody else's (services/big2-game.js).
export async function fundBig2Bot(tx, { gameId, userId, amount }) {
  const held = await gamePointBalance(tx, userId);
  const needed = amount - held;
  if (needed <= 0) return;
  const moved = await moveShanHouseFunds(tx, { requestId: `big2_bot_hold_${gameId}_user_${userId}`,
    type: 'bankroll_hold', amount: needed, note: `Big 2 game ${gameId}: bot ${userId} stake` });
  if (!moved) throw badRequest('House wallet မပါဝင်သဖြင့် bot ကစားမရပါ — ရှမ်းကိုးမီး House wallet ကို ဖွင့်ပါ');
  await applyGamePoints(tx, userId, needed, 'deposit', { note: `Big 2 game ${gameId}: house stake for bot` });
}

// And whatever the bot is left holding when the game settles goes back to the house, so the house
// has won or lost exactly what its bot did and the bot's wallet is nought again.
export async function returnBig2Bot(tx, { gameId, userId }) {
  const balance = await gamePointBalance(tx, userId);
  if (balance <= 0) return 0;
  await applyGamePoints(tx, userId, -balance, 'refund', { note: `Big 2 game ${gameId}: bot returns the house stake` });
  await moveShanHouseFunds(tx, { requestId: `big2_bot_return_${gameId}_user_${userId}`,
    type: 'bankroll_return', amount: balance, note: `Big 2 game ${gameId}: bot ${userId} returns` });
  return balance;
}

// ---------------------------------------------------------------- how a bot plays

// Every play of each size the hand can make, cheapest first. Only the sizes the game knows are
// looked for, and `readPlay` says whether a set of cards is a play at all (big2-cards.js).
function playsOfSize(hand, size) {
  const cards = ascending(hand);
  const found = [];
  const walk = (start, picked) => {
    if (picked.length === size) {
      const play = readPlay(picked);
      if (play) found.push(play);
      return;
    }
    // Five-card hands out of thirteen cards is 1,287 combinations: small enough to simply look.
    for (let i = start; i < cards.length; i += 1) walk(i + 1, [...picked, cards[i]]);
  };
  walk(0, []);
  return found.sort((a, b) => {
    const kinds = FIVE_CARD_KINDS.indexOf(a.kind) - FIVE_CARD_KINDS.indexOf(b.kind);
    return kinds !== 0 ? kinds : cardValue(a.high) - cardValue(b.high);
  });
}

// The sizes a lead is looked for in, most cards first: a lead that sheds five beats one that sheds
// one, both for the bot's own hand and for the table, since a bot that only ever led single cards
// would mean a player never got a pair, a triple or five cards of one suit to answer — and so never
// got to play theirs (online-mobile/lib/screens/big2_plays.dart offers the ဖဲရွေး buttons for
// exactly the size that is on the table).
const LEAD_SIZES = [5, 3, 2, 1];

// What the bot plays, or null to pass.
//
//   * following a play, it answers with the cheapest thing that beats it, so its big cards are kept
//     for when they are needed, and passes when it holds nothing of that size that can;
//   * leading, it plays the cheapest play of the most cards it can make — five, three, two, then a
//     single — and never spends a ၂ on a lead while anything else will do, that card being the one
//     nobody can beat;
//   * opening the game, the ၃ ဒေါင့် has to be in the play, so every lead it looks at holds it.
//
// It is a plain player, not a clever one: the house's bots are there to make a table playable, and
// a lone player who sits down should be able to beat them. Shedding the most cards is no cleverness
// either — it breaks up pairs and runs to do it.
export function chooseBig2Play(hand, tableCards, { mustInclude = null } = {}) {
  if (!Array.isArray(hand) || hand.length === 0) return null;
  const table = tableCards ? readPlay(tableCards) : null;
  const holdsOpener = (play) => !mustInclude || play.cards.some((card) => sameCard(card, mustInclude));
  if (!table) {
    for (const size of LEAD_SIZES) {
      if (hand.length < size) continue;
      const plays = playsOfSize(hand, size).filter(holdsOpener);
      // The ၂ is kept back, unless a single is all that is left to lead.
      const lead = plays.find((play) => play.high.rank !== '2') ?? (size === 1 ? plays[0] : null);
      if (lead) return lead.cards;
    }
    return null;
  }
  const answer = playsOfSize(hand, table.size).find((play) => beats(play, table) && holdsOpener(play));
  return answer ? answer.cards : null;
}
