import { all, one } from '../db.js';
import { badRequest, forbidden, notFound } from '../errors.js';
import {
  ascending, cardKey, dealHands, handHolds, isPermutationOf, MIN_PLAYERS, TIERS,
} from './russian-cards.js';
import { evaluateTier, readArrangement } from './russian-hands.js';
import { arrangeRussianHand, fundRussianBot, returnRussianBot, russianBotIds } from './russian-bot.js';
import { russianRates, russianRules, russianSettings, russianTimes } from './russian-settings.js';
import { russianHouseFee, russianMaximumLoss, scoreRussianGame } from './russian-scoring.js';
import { applyGamePoints, gamePointBalance } from './game-points.js';
import { creditShanHouseFee } from './shan-house-wallet.js';

// A game of ရာရှင်, from the deal to the showdown. The caller owns the write transaction.
//
// The money moves AT THE LOCK, in the transaction that reads the arrangements — never later. A
// reveal window with the money still outstanding is a window the process can die in, and it buys
// nothing a player can see. What the table costs is held out of every wallet before the cards come
// out, as both other games hold theirs, so nobody plays a hand they cannot pay for; what is left of
// the hold comes back at the lock (services/russian-scoring.js).
//
// private_state is never served as it stands:
//
//   order     the user ids in seat order;
//   hands     each seat's thirteen cards;
//   drafts    what each seat has arranged so far — { top, middle, bottom, submitted, at } — which
//             is kept on the server rather than in the app so that a phone which dies mid-arrange
//             gets the cards back where its player left them;
//   arrangeMs the window this game was dealt with, so changing the room never shortens one already
//             under way.

const EMPTY_DRAFT = () => ({ top: [], middle: [], bottom: [], submitted: false, at: null });

const parse = (value) => (value ? JSON.parse(value) : null);

const saveState = (tx, gameId, state) =>
  tx.execute({ sql: 'UPDATE russian_games SET private_state = ? WHERE id = ?', args: [JSON.stringify(state), gameId] });

// ---------------------------------------------------------------- what a client may see

// The one way game state reaches a client. Until the lock a seat is shown its own thirteen cards,
// its own arrangement and its own foul verdict, and of everybody else only whether they have
// finished. After the lock every hand is face up, because that is what a showdown is.
export function publicRussianGame(game, state, seats, userId, { now = Date.now() } = {}) {
  const rules = parse(game.rules_json) ?? {};
  const revealed = game.status !== 'arranging';
  const mine = state.hands[userId] ?? null;
  const draft = state.drafts?.[userId] ?? EMPTY_DRAFT();
  const seatRow = (id) => seats.find((row) => Number(row.user_id) === Number(id));
  return {
    id: Number(game.id),
    room_id: Number(game.room_id),
    status: game.status,
    mode: game.mode,
    dealer_user_id: game.dealer_user_id === null ? null : Number(game.dealer_user_id),
    rules,
    // What this game is played for, copied off the room when the cards came out.
    rates: russianRates(game),
    times: russianTimes(game),
    fee_percent: Number(game.fee_percent ?? 0),
    arrange_deadline_ms: Number(game.arrange_deadline_ms),
    showdown_until_ms: game.showdown_until_ms === null ? null : Number(game.showdown_until_ms),
    // The app counts its clock off the gap between these two, never off the phone's own time.
    server_now_ms: now,
    locked_by: game.locked_by === null ? null : Number(game.locked_by),
    lock_reason: game.lock_reason ?? null,
    seats: state.order.map((id, seat) => {
      const row = seatRow(id);
      const other = {
        user_id: id,
        seat,
        submitted: Boolean(state.drafts?.[id]?.submitted),
        auto_arranged: Number(row?.auto_arranged ?? 0) === 1,
        bot: (state.bots ?? []).includes(id),
      };
      if (!revealed) return other;
      // Past the lock: the arrangement as it was locked, and what each hand came to.
      const arrangement = { top: parse(row?.top_json), middle: parse(row?.middle_json), bottom: parse(row?.bottom_json) };
      return {
        ...other,
        ...arrangement,
        categories: Object.fromEntries(TIERS.map(({ tier }) => {
          const cards = arrangement[tier];
          if (!cards) return [tier, null];
          const read = evaluateTier(cards, rules);
          return [tier, { category: read.category, label: read.label }];
        })),
        fouled: Number(row?.fouled ?? 0) === 1,
        foul_reason: row?.foul_reason ?? null,
        // What the game did to this seat's wallet: + to them, − from them, and the house's cut of
        // a win. Nought at a table played for nothing.
        delta: row?.delta === null || row?.delta === undefined ? null : Number(row.delta),
        fee: row?.fee === null || row?.fee === undefined ? null : Number(row.fee),
      };
    }),
    // This seat's own hand. The cards it has placed are still listed here, so the app can draw the
    // rail and the tiers from one list and never disagree with itself.
    my_cards: mine ? ascending(mine) : [],
    my_draft: { top: draft.top ?? [], middle: draft.middle ?? [], bottom: draft.bottom ?? [] },
    my_submitted: Boolean(draft.submitted),
    my_check: mine ? readArrangement(draft, mine, rules) : null,
    // What was held out of this reader's own wallet when the cards came out, so the table can say
    // what it is risking rather than leaving the figure to be guessed at.
    my_reserved: Number(seatRow(userId)?.reserved ?? 0),
    can_lock: canLock(game, state, userId, now),
  };
}

// Whether this reader may call the table. ဒိုင်ဖမ်းခြင်း belongs to the ဒိုင် of a vs_dealer room, and
// not before the room's floor has passed: without that floor a quick dealer locks the table on
// players who have not finished reading their own hand, which is the one way this game can be made
// unfair by design (docs/russian-plan.md §6).
function canLock(game, state, userId, now) {
  if (game.status !== 'arranging') return false;
  if (game.mode !== 'vs_dealer') return false;
  if (Number(game.dealer_user_id) !== Number(userId)) return false;
  return now >= Number(state.lockAfterMs ?? 0);
}

// ---------------------------------------------------------------- dealing

export async function startRussianGame(tx, { roomId, userId, now = Date.now(), automatic = false }) {
  const room = await one(tx, `SELECT id, owner_id, kind, mode, seats, arrange_seconds,
    top_rate, middle_rate, bottom_rate, top_trips_times, quads_times, straight_flush_times
    FROM russian_rooms WHERE id = ? AND status = 'open'`, [roomId]);
  if (!room) throw notFound('Room not found');
  const seated = await all(tx, `SELECT m.user_id FROM russian_room_members m JOIN users u ON u.id = m.user_id
    WHERE m.room_id = ? AND u.status = 'active' ORDER BY m.joined_at, m.user_id`, [roomId]);
  const players = seated.map((row) => Number(row.user_id));
  if (!players.includes(userId)) throw forbidden('ဤစားပွဲတွင် ထိုင်ထားသူသာ ပွဲစနိုင်သည်');
  // A player's own table is dealt by whoever opened it; at the house's table anybody seated may,
  // since the bots hold the other seats and there is nobody to wait for.
  if (!automatic && room.kind === 'private' && Number(room.owner_id) !== userId) throw forbidden('ကစားခန်း ဖွင့်ထားသူသာ ပွဲစနိုင်သည်');
  if (players.length < MIN_PLAYERS) throw badRequest(`ကစားသမား အနည်းဆုံး ${MIN_PLAYERS} ဦး လိုပါသည်`);
  if (await one(tx, `SELECT id FROM russian_games WHERE room_id = ? AND status IN ('arranging', 'showdown')`, [roomId])) {
    throw badRequest('ပွဲ ကစားနေပါသည်');
  }
  const bots = await russianBotIds(tx);
  if (!players.some((player) => !bots.includes(player))) throw badRequest('အနည်းဆုံး ကစားသမား တစ်ဦး လိုပါသည်');

  const settings = await russianSettings(tx);
  const arrangeMs = Number(room.arrange_seconds) * 1000;
  // What the table is played for, copied off the room so that changing the room cannot change a
  // game already being played, and the house's cut as it stands now.
  const rates = russianRates(room);
  const times = russianTimes(room);
  const holdFor = (player) => russianMaximumLoss({
    players: players.length, mode: room.mode, rates, times,
    isDealer: room.mode === 'vs_dealer' && Number(player) === Number(userId),
  });
  // Every seat has to be able to pay the worst this table can ask of it. At a ဒိုင် table that
  // is not the same figure for everybody: the ဒိုင် faces the whole table and the players face
  // only the ဒိုင်, so the ဒိုင်'s hold is the table's and a player's is one share of it.
  for (const player of players) {
    if (bots.includes(player)) continue;
    const hold = holdFor(player);
    if (hold <= 0) continue;
    if (await gamePointBalance(tx, player) < hold) {
      throw badRequest(`ကစားသမားတစ်ဦးအတွက် ပွိုင့် မလုံလောက်ပာ — အနည်းဆုံး ${hold} point လိုသည်`);
    }
  }
  const hands = dealHands(players.length);
  const state = {
    order: players,
    bots: players.filter((player) => bots.includes(player)),
    hands: Object.fromEntries(players.map((player, seat) => [player, hands[seat]])),
    drafts: Object.fromEntries(players.map((player) => [player, EMPTY_DRAFT()])),
    arrangeMs,
    lockAfterMs: now + settings.lock_after_seconds * 1000,
    showdownMs: settings.showdown_seconds * 1000,
  };
  const game = await one(tx, `INSERT INTO russian_games(room_id, mode, dealer_user_id, rules_json, private_state,
      arrange_deadline_ms, top_rate, middle_rate, bottom_rate, top_trips_times, quads_times,
      straight_flush_times, fee_percent)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    RETURNING id, room_id, status, mode, dealer_user_id, rules_json, arrange_deadline_ms,
      showdown_until_ms, locked_by, lock_reason, top_rate, middle_rate, bottom_rate,
      top_trips_times, quads_times, straight_flush_times, fee_percent`,
    [roomId, room.mode, room.mode === 'vs_dealer' ? userId : null,
      JSON.stringify(russianRules(settings)), JSON.stringify(state), now + arrangeMs,
      rates.top, rates.middle, rates.bottom,
      times.top_trips, times.quads, times.straight_flush, settings.fee_percent]);
  for (const [seat, player] of players.entries()) {
    const hold = holdFor(player);
    // The house's own bots are funded out of the house wallet when the cards come out, so a bot
    // wins and loses the house's money and not nobody's (services/russian-bot.js).
    if (bots.includes(player)) await fundRussianBot(tx, { gameId: game.id, userId: player, amount: hold });
    if (hold > 0) {
      await applyGamePoints(tx, player, -hold, 'bet', { note: `ရာရှင် game ${game.id}: stake held` });
    }
    await tx.execute({ sql: 'INSERT INTO russian_game_seats(game_id, user_id, seat, reserved) VALUES (?, ?, ?, ?)',
      args: [game.id, player, seat, hold] });
  }
  // The house's own seats arrange at once: a bot has nothing to think about that a player should
  // wait for, and a table of one player and three bots then only ever waits for the player.
  for (const bot of state.bots) await arrangeForSeat(tx, game.id, bot, { now });
  return game;
}

// A public house table stays open when its last real player leaves. If the hand is still being
// arranged, cancel it and return every hold; if it has already reached showdown, its settlement
// has already been paid, so simply end the reveal window. The caller refills the vacant seats with
// bots in the same transaction, leaving the room ready for the next player to start a fresh game.
export async function resetRussianGameForEmptyPublicRoom(tx, roomId) {
  const game = await one(tx, `SELECT id, status, private_state FROM russian_games
    WHERE room_id = ? AND status IN ('arranging', 'showdown')`, [roomId]);
  if (!game) return { reset: false };
  if (game.status === 'arranging') {
    const seats = await all(tx, 'SELECT user_id, reserved FROM russian_game_seats WHERE game_id = ?', [game.id]);
    const bots = await russianBotIds(tx);
    for (const seat of seats) {
      const amount = Number(seat.reserved ?? 0);
      if (amount > 0) await applyGamePoints(tx, Number(seat.user_id), amount, 'refund',
        { note: `ရာရှင် game ${game.id}: all players left before showdown; hold returned` });
      if (bots.includes(Number(seat.user_id))) await returnRussianBot(tx, { gameId: game.id, userId: Number(seat.user_id) });
    }
    const state = JSON.parse(game.private_state);
    state.cancelled = true;
    state.cancelReason = 'all_players_left';
    await tx.execute({ sql: `UPDATE russian_games SET private_state = ?, status = 'settled',
      settled_at = datetime('now') WHERE id = ? AND status = 'arranging'`, args: [JSON.stringify(state), game.id] });
    return { reset: true, cancelled: true };
  }
  await tx.execute({ sql: `UPDATE russian_games SET status = 'settled', settled_at = datetime('now')
    WHERE id = ? AND status = 'showdown'`, args: [game.id] });
  return { reset: true, cancelled: false };
}

// ---------------------------------------------------------------- arranging

async function loadArranging(tx, gameId) {
  const game = await one(tx, `SELECT id, room_id, status, mode, dealer_user_id, rules_json, private_state,
    arrange_deadline_ms, showdown_until_ms, locked_by, lock_reason, top_rate, middle_rate, bottom_rate,
    top_trips_times, quads_times, straight_flush_times, fee_percent FROM russian_games
    WHERE id = ? AND status = 'arranging'`, [gameId]);
  if (!game) throw notFound('Game not found');
  return { game, state: JSON.parse(game.private_state) };
}

// Checks a submitted arrangement is made of this seat's own cards and nothing else.
//
// A draft may be part-finished — that is how the app saves a player's work as they go — but every
// card in it has to be one they were dealt, no card may appear twice, and no card may be in two
// tiers at once. A FINISHED arrangement has to be the whole hand: 3 + 5 + 5, a permutation of the
// thirteen. This is the check the whole game rests on (docs/russian-plan.md §2.4).
function readDraft(draft, hand) {
  const tiers = {};
  const seen = new Set();
  let placed = 0;
  for (const { tier, size, label } of TIERS) {
    const cards = draft?.[tier] ?? [];
    if (!Array.isArray(cards)) throw badRequest('ဖဲစီပုံ မမှန်ပါ');
    if (cards.length > size) throw badRequest(`${label}ဖဲ ${size} ချပ်သာ ထားနိုင်သည်`);
    for (const card of cards) {
      const key = cardKey(card);
      if (seen.has(key)) throw badRequest('ဖဲတစ်ချပ်ကို နှစ်နေရာ ထားလို့ မရပါ');
      seen.add(key);
    }
    if (!handHolds(hand, cards)) throw badRequest('သင့်လက်ထဲတွင် မရှိသော ဖဲ ပါနေပါသည်');
    tiers[tier] = cards;
    placed += cards.length;
  }
  const complete = TIERS.every(({ tier, size }) => tiers[tier].length === size);
  if (complete && !isPermutationOf(hand, [tiers.top, tiers.middle, tiers.bottom].flat())) {
    throw badRequest('ဖဲ ၁၃ ချပ် အကုန် ထားရမည်');
  }
  return { tiers, complete, placed };
}

// Saves what a seat has arranged, and says what it comes to. Submitting again replaces what was
// there before, right up to the lock: a player may change their mind as often as they like.
//
// A FOUL IS NOT AN ERROR. It comes back as a verdict with the arrangement accepted, because
// arranging badly is a thing a player is allowed to do with their eyes open — the server's job is
// to say so plainly and then honour it.
export async function arrangeRussianSeat(tx, { gameId, userId, draft, submit = false, now = Date.now() }) {
  const { game, state } = await loadArranging(tx, gameId);
  const hand = state.hands[userId];
  if (!hand) throw forbidden('ဤပွဲတွင် မပါဝင်ပါ');
  if (now >= Number(game.arrange_deadline_ms)) throw badRequest('ဖဲစီချိန် ကုန်သွားပါပြီ');
  const read = readDraft(draft, hand);
  if (submit && !read.complete) throw badRequest('ဖဲ ၁၃ ချပ် အကုန် ထားပြီးမှ တင်နိုင်ပါမည်');
  state.drafts[userId] = { ...read.tiers, submitted: submit, at: now };
  await saveState(tx, gameId, state);
  if (submit) {
    await tx.execute({ sql: `UPDATE russian_game_seats SET submitted_at = datetime('now') WHERE game_id = ? AND user_id = ?`,
      args: [gameId, userId] });
  }
  const rules = parse(game.rules_json) ?? {};
  return {
    draft: state.drafts[userId],
    submitted: submit,
    check: readArrangement(read.tiers, hand, rules),
  };
}

// The house arranges a seat's hand for it: a bot's own seat at the deal, or a seat that never
// finished when the table is locked. It never fouls (services/russian-bot.js).
async function arrangeForSeat(tx, gameId, userId, { now = Date.now(), auto = false } = {}) {
  const game = await one(tx, `SELECT id, rules_json, private_state FROM russian_games WHERE id = ?`, [gameId]);
  const state = JSON.parse(game.private_state);
  const hand = state.hands[userId];
  if (!hand) return null;
  const rules = parse(game.rules_json) ?? {};
  const best = arrangeRussianHand(hand, rules);
  state.drafts[userId] = { top: best.top, middle: best.middle, bottom: best.bottom, submitted: true, at: now };
  await saveState(tx, gameId, state);
  await tx.execute({ sql: `UPDATE russian_game_seats SET submitted_at = datetime('now'), auto_arranged = ?
    WHERE game_id = ? AND user_id = ?`, args: [auto ? 1 : 0, gameId, userId] });
  return best;
}

// What the ဖဲစီပေး button offers: the house's own answer for this hand, for the player to take or
// leave. It arranges nothing — the player still has to submit it.
export async function suggestRussianArrangement(tx, { gameId, userId }) {
  const { game, state } = await loadArranging(tx, gameId);
  const hand = state.hands[userId];
  if (!hand) throw forbidden('ဤပွဲတွင် မပါဝင်ပါ');
  const rules = parse(game.rules_json) ?? {};
  const best = arrangeRussianHand(hand, rules);
  return { top: best.top, middle: best.middle, bottom: best.bottom,
    check: readArrangement(best, hand, rules) };
}

// ---------------------------------------------------------------- the lock

// Locks the table and turns every hand face up. ONE transaction does all of it, because a lock that
// is half done is a table some clients can still arrange at: the status moves inside the same
// transaction that reads the arrangements, so there is no window to slip a card through.
//
// `reason` says who called it: 'all_submitted' (the table finished by itself), 'dealer' (ဒိုင်ဖမ်း),
// or 'timeout' (the window ran out). A seat that never finished is arranged for by the house rather
// than fouled — fouling it would punish a lost signal instead of a bad decision.
export async function lockRussianGame(tx, { gameId, userId = null, reason, now = Date.now() }) {
  const { game, state } = await loadArranging(tx, gameId);
  if (reason === 'dealer' && !canLock(game, state, userId, now)) throw forbidden('ဒိုင်ဖမ်းခွင့် မရှိပါ');

  for (const player of state.order) {
    if (!state.drafts?.[player]?.submitted) await arrangeForSeat(tx, gameId, player, { now, auto: true });
  }
  // Re-read: arrangeForSeat wrote the state back for each seat it filled in.
  const filled = JSON.parse((await one(tx, 'SELECT private_state FROM russian_games WHERE id = ?', [gameId])).private_state);
  const rules = parse(game.rules_json) ?? {};
  const locked = [];
  for (const player of filled.order) {
    const draft = filled.drafts[player];
    const check = readArrangement(draft, filled.hands[player], rules);
    locked.push({
      userId: player,
      arrangement: { top: draft.top, middle: draft.middle, bottom: draft.bottom },
      fouled: check.foul,
    });
    await tx.execute({ sql: `UPDATE russian_game_seats SET top_json = ?, middle_json = ?, bottom_json = ?,
      fouled = ?, foul_reason = ? WHERE game_id = ? AND user_id = ?`,
      args: [JSON.stringify(draft.top), JSON.stringify(draft.middle), JSON.stringify(draft.bottom),
        check.foul ? 1 : 0, check.reason ?? null, gameId, player] });
  }
  await tx.execute({ sql: `UPDATE russian_games SET status = 'showdown', locked_at = datetime('now'),
    locked_by = ?, lock_reason = ?, showdown_until_ms = ? WHERE id = ?`,
    args: [userId, reason, now + 10000, gameId] });
  // The money, in this same transaction. A lock that leaves a settlement to be done later is a
  // settlement that can be left undone.
  const settlement = await settleRussianGame(tx, { gameId, game, seats: locked, rules });
  return { locked: true, reason, settlement };
}

// Settles a locked game: the pairs are worked out, every wallet moves, and the house takes its cut
// of what anybody won. The deltas sum to nought before the fee, so the game moves points between
// the players and creates none (services/russian-scoring.js).
async function settleRussianGame(tx, { gameId, game, seats, rules }) {
  const rates = russianRates(game);
  const times = russianTimes(game);
  const { pairs, seats: scored } = scoreRussianGame({
    seats, mode: game.mode, dealerUserId: game.dealer_user_id, rates, times, rules,
  });
  for (const pair of pairs) {
    await tx.execute({ sql: `INSERT INTO russian_game_pairs(game_id, a_user_id, b_user_id, top, middle, bottom,
        top_points, middle_points, bottom_points, reason, points) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [gameId, pair.a, pair.b, pair.top, pair.middle, pair.bottom,
        pair.top_points, pair.middle_points, pair.bottom_points, pair.reason, pair.points] });
  }
  // The house only takes a cut it can record: without the house ledger there is nowhere to put it,
  // and points taken off a player's winnings have to land somewhere (services/shan-house-wallet.js).
  const ledger = await one(tx, "SELECT key FROM settings WHERE key = 'shan_house_ledger_enabled' AND value = '1'");
  const feePercent = ledger ? Number(game.fee_percent ?? 0) : 0;
  const bots = await russianBotIds(tx);
  const held = await all(tx, 'SELECT user_id, reserved FROM russian_game_seats WHERE game_id = ?', [gameId]);
  const settled = [];
  for (const row of scored) {
    const reserved = Number(held.find((seat) => Number(seat.user_id) === Number(row.userId))?.reserved ?? 0);
    const fee = russianHouseFee(row.delta, feePercent);
    // Back comes what was held, plus or minus what the game did, less the house's cut of a win.
    const back = reserved + row.delta - fee;
    if (back > 0) {
      await applyGamePoints(tx, row.userId, back, row.delta > 0 ? 'win' : 'refund',
        { note: `ရာရှင် game ${gameId}: ${row.delta >= 0 ? 'won' : 'lost'} ${Math.abs(row.delta)}; fee ${fee}` });
    }
    if (fee > 0) {
      await creditShanHouseFee(tx, { amount: fee, requestId: `russian_game_fee_${gameId}_user_${row.userId}`,
        note: `ရာရှင် game ${gameId} fee from ${row.userId}` });
    }
    await tx.execute({ sql: 'UPDATE russian_game_seats SET delta = ?, fee = ? WHERE game_id = ? AND user_id = ?',
      args: [row.delta, fee, gameId, row.userId] });
    // A bot is the house: whatever it is left holding goes back there, so the house has won or lost
    // exactly what its bot did and the bot's wallet is nought again (services/russian-bot.js).
    if (bots.includes(Number(row.userId))) await returnRussianBot(tx, { gameId, userId: row.userId });
    settled.push({ ...row, fee, returned: back });
  }
  return { pairs, seats: settled };
}

// A table whose seats have all finished or whose arranging window has expired locks here.
// The showdown remains visible until a participant closes it after the minimum display time.
//
// Every player's own app calls this, so a table with one phone awake on it still finishes. The
// background worker calls it as well, for the table everybody has walked away from.
export async function advanceRussianGame(tx, gameId, now = Date.now()) {
  const game = await one(tx, `SELECT id, status, mode, private_state, arrange_deadline_ms, showdown_until_ms
    FROM russian_games WHERE id = ?`, [gameId]);
  if (!game) return { acted: false };
  if (game.status === 'arranging') {
    const state = JSON.parse(game.private_state);
    const everybody = state.order.every((player) => state.drafts?.[player]?.submitted);
    if (everybody) return { acted: true, ...await lockRussianGame(tx, { gameId, reason: 'all_submitted', now }) };
    if (now >= Number(game.arrange_deadline_ms)) {
      return { acted: true, ...await lockRussianGame(tx, { gameId, reason: 'timeout', now }) };
    }
    return { acted: false };
  }
  return { acted: false };
}

export async function closeRussianResult(tx, { gameId, userId, now = Date.now() }) {
  const game = await one(tx, 'SELECT id, room_id, status, showdown_until_ms FROM russian_games WHERE id = ?', [gameId]);
  if (!game) throw notFound('Game not found');
  const seat = await one(tx, `SELECT s.user_id FROM russian_game_seats s
    JOIN russian_room_members m ON m.room_id = ? AND m.user_id = s.user_id
    WHERE s.game_id = ? AND s.user_id = ?`, [game.room_id, gameId, userId]);
  if (!seat) throw forbidden('ဤပွဲတွင် ပါဝင်သူသာ ရလဒ်ပိတ်နိုင်သည်');
  if (game.status !== 'showdown') return { closed: false, roomId: Number(game.room_id) };
  if (now < Number(game.showdown_until_ms)) throw badRequest('ရလဒ်ကို ၁၀ စက္ကန့် ကြည့်ပြီးမှ ပိတ်နိုင်ပါသည်');
  await tx.execute({ sql: "UPDATE russian_games SET status = 'settled', settled_at = datetime('now') WHERE id = ? AND status = 'showdown'", args: [gameId] });
  return { closed: true, roomId: Number(game.room_id) };
}

// ---------------------------------------------------------------- reading a game back

export async function russianGameSeats(tx, gameId) {
  return all(tx, `SELECT s.user_id, s.seat, s.top_json, s.middle_json, s.bottom_json, s.submitted_at,
    s.auto_arranged, s.fouled, s.foul_reason, s.reserved, s.delta, s.fee, u.username, u.name, u.name_mm
    FROM russian_game_seats s JOIN users u ON u.id = s.user_id WHERE s.game_id = ? ORDER BY s.seat`, [gameId]);
}

export async function russianGameRow(tx, gameId) {
  return one(tx, `SELECT id, room_id, status, mode, dealer_user_id, rules_json, private_state,
    arrange_deadline_ms, showdown_until_ms, locked_by, lock_reason, created_at, settled_at,
    top_rate, middle_rate, bottom_rate, top_trips_times, quads_times, straight_flush_times, fee_percent
    FROM russian_games WHERE id = ?`, [gameId]);
}

// What a finished game came to, for the table to show afterwards and for a player to read back.
// Never served for a game still being arranged — that would be a free look at the table.
export async function russianGameResult(tx, gameId) {
  const game = await russianGameRow(tx, gameId);
  if (!game || game.status === 'arranging') return null;
  if (parse(game.private_state)?.cancelled) return null;
  const rules = parse(game.rules_json) ?? {};
  const seats = (await russianGameSeats(tx, gameId)).map((row) => {
    const arrangement = Object.fromEntries(TIERS.map(({ tier }) => [tier, parse(row[`${tier}_json`])]));
    return {
      user_id: Number(row.user_id), seat: Number(row.seat),
      username: row.username, name: row.name, name_mm: row.name_mm,
      ...arrangement,
      categories: Object.fromEntries(TIERS.map(({ tier }) => {
        const cards = arrangement[tier];
        if (!cards) return [tier, null];
        const read = evaluateTier(cards, rules);
        return [tier, { category: read.category, label: read.label }];
      })),
      auto_arranged: Number(row.auto_arranged) === 1,
      fouled: Number(row.fouled ?? 0) === 1,
      foul_reason: row.foul_reason ?? null,
      reserved: Number(row.reserved ?? 0),
      delta: row.delta === null ? null : Number(row.delta),
      fee: row.fee === null ? null : Number(row.fee),
    };
  });
  // What every pair came to, read back from what was written at the lock rather than worked out
  // again: a settlement recomputed months later out of the cards is not an answer to "show me"
  // (db/migrations/044_russian_stakes.sql).
  const pairs = (await all(tx, `SELECT a_user_id, b_user_id, top, middle, bottom,
    top_points, middle_points, bottom_points, reason, points FROM russian_game_pairs
    WHERE game_id = ? ORDER BY a_user_id, b_user_id`, [gameId])).map((row) => ({
      a: Number(row.a_user_id), b: Number(row.b_user_id),
      top: Number(row.top), middle: Number(row.middle), bottom: Number(row.bottom),
      top_points: Number(row.top_points), middle_points: Number(row.middle_points),
      bottom_points: Number(row.bottom_points),
      reason: row.reason, points: Number(row.points),
    }));
  return {
    id: Number(game.id), room_id: Number(game.room_id), status: game.status, mode: game.mode,
    dealer_user_id: game.dealer_user_id === null ? null : Number(game.dealer_user_id),
    rules, rates: russianRates(game), times: russianTimes(game),
    fee_percent: Number(game.fee_percent ?? 0),
    locked_by: game.locked_by === null ? null : Number(game.locked_by),
    lock_reason: game.lock_reason ?? null, settled_at: game.settled_at,
    seats, pairs,
  };
}
