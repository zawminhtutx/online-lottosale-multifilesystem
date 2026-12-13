import { all, one } from '../db.js';
import { requirePrivateRoomTime } from './private-room-rent.js';
import { badRequest, forbidden, notFound } from '../errors.js';
import { dealFifth, dealFour, isPermutationOf, MIN_PLAYERS } from './boogyi-cards.js';
import { autoArrange, compareHands, isDoubled, poke, readHand, settleVsBanker } from './boogyi-hands.js';
import {
  arrangeBoogyiHand, boogyiBotIds, fillBoogyiBotSeats, fundBoogyiBot, returnBoogyiBot,
} from './boogyi-bot.js';
import { boogyiSettings } from './boogyi-settings.js';
import { applyGamePoints, gamePointBalance } from './game-points.js';

const parse = (value) => (value ? JSON.parse(value) : null);
const saveState = (tx, gameId, state) =>
  tx.execute({ sql: 'UPDATE boogyi_games SET private_state = ? WHERE id = ?', args: [JSON.stringify(state), gameId] });

const ACTIVE = `status IN ('banker_ask','betting','arranging','showdown')`;

function revealed(status) {
  return status === 'showdown' || status === 'settled';
}

function fifthDealt(state) {
  return Boolean(state.fifthDealt);
}

// ---------------------------------------------------------------- public view

export function publicBoogyiGame(game, state, seats, userId, { now = Date.now() } = {}) {
  const showAll = revealed(game.status);
  const seatRow = (id) => seats.find((row) => Number(row.user_id) === Number(id));
  const myId = Number(userId);
  return {
    id: Number(game.id),
    room_id: Number(game.room_id),
    status: game.status,
    bet_min: Number(game.bet_min),
    bet_max: Number(game.bet_max),
    banker_user_id: game.banker_user_id === null ? null : Number(game.banker_user_id),
    phase_deadline_ms: game.phase_deadline_ms === null ? null : Number(game.phase_deadline_ms),
    showdown_until_ms: game.showdown_until_ms === null ? null : Number(game.showdown_until_ms),
    server_now_ms: now,
    fifth_dealt: fifthDealt(state),
    seats: state.order.map((id, seat) => {
      const row = seatRow(id);
      const bot = (state.bots ?? []).includes(id);
      const cards = state.hands?.[id] ?? [];
      const draft = state.drafts?.[id] ?? { top: [], bottom: [], submitted: false };
      const base = {
        user_id: id,
        seat,
        bot,
        bet: row?.bet === null || row?.bet === undefined ? null : Number(row.bet),
        want_banker: row?.want_banker === null || row?.want_banker === undefined ? null : Number(row.want_banker) === 1,
        submitted: Boolean(draft.submitted) || Number(row?.submitted ?? 0) === 1,
        auto_arranged: Number(row?.auto_arranged ?? 0) === 1,
        card_count: cards.length,
      };
      if (showAll) {
        const top = parse(row?.top_json) ?? draft.top;
        const bottom = parse(row?.bottom_json) ?? draft.bottom;
        const hand = top?.length === 2 && bottom?.length === 3 ? readHand(top, bottom) : null;
        return {
          ...base,
          top,
          bottom,
          valid_bottom: hand ? hand.valid : null,
          poke: hand ? hand.poke : null,
          doubled: hand ? hand.doubled : null,
          delta: row?.delta === null || row?.delta === undefined ? null : Number(row.delta),
        };
      }
      if (id === myId) {
        // Own cards: first 4 always face-up; 5th face-down until flip/arrange client-side.
        const known = fifthDealt(state) ? cards : cards.slice(0, 4);
        return {
          ...base,
          my_cards: known,
          my_fifth_hidden: fifthDealt(state) && cards.length === 5,
          my_fifth: fifthDealt(state) ? cards[4] : null,
          my_draft: { top: draft.top ?? [], bottom: draft.bottom ?? [] },
          my_submitted: Boolean(draft.submitted),
        };
      }
      return base;
    }),
    my_reserved: Number(seatRow(myId)?.reserved ?? 0),
  };
}

// ---------------------------------------------------------------- start / deal 4

export async function startBoogyiGame(tx, { roomId, userId, now = Date.now() }) {
  await requirePrivateRoomTime(tx, 'boogyi', roomId, now);
  const room = await one(tx, `SELECT id, owner_id, kind, seats, bet_min, bet_max FROM boogyi_rooms
    WHERE id = ? AND status = 'open'`, [roomId]);
  if (!room) throw notFound('Room not found');
  await fillBoogyiBotSeats(tx, roomId);
  const seated = await all(tx, `SELECT m.user_id FROM boogyi_room_members m JOIN users u ON u.id = m.user_id
    WHERE m.room_id = ? AND u.status = 'active' ORDER BY m.joined_at, m.user_id`, [roomId]);
  const players = seated.map((row) => Number(row.user_id));
  if (!players.includes(userId)) throw forbidden('ဤစားပွဲတွင် ထိုင်ထားသူသာ ပွဲစနိုင်သည်');
  if (players.length < MIN_PLAYERS) throw badRequest(`ကစားသမား အနည်းဆုံး ${MIN_PLAYERS} ဦး လိုပါသည်`);
  if (await one(tx, `SELECT id FROM boogyi_games WHERE room_id = ? AND ${ACTIVE}`, [roomId])) {
    throw badRequest('ပွဲ ကစားနေပါသည်');
  }
  const bots = await boogyiBotIds(tx);
  const humans = players.filter((id) => !bots.includes(id));
  if (humans.length < 1) throw badRequest('အနည်းဆုံး ကစားသမား တစ်ဦး လိုပါသည်');

  const settings = await boogyiSettings(tx);
  const betMin = Number(room.bet_min);
  const betMax = Number(room.bet_max);
  // Worst case: become banker and lose 2× bet_max to every other seat.
  const hold = betMax * 2 * (players.length - 1);
  for (const player of humans) {
    if (hold > 0 && await gamePointBalance(tx, player) < hold) {
      throw badRequest(`ကစားသမားတစ်ဦးအတွက် ပွိုင့် မလုံလောက်ပါ — အနည်းဆုံး ${hold} point လိုသည်`);
    }
  }

  const { hands, deck } = dealFour(players.length);
  const soloHuman = humans.length === 1;
  const status = soloHuman ? 'betting' : 'banker_ask';
  const deadlineMs = soloHuman
    ? now + settings.betting_seconds * 1000
    : now + settings.banker_ask_seconds * 1000;
  const bankerUserId = soloHuman ? bots.find((id) => players.includes(id)) ?? null : null;

  const state = {
    order: players,
    bots: players.filter((id) => bots.includes(id)),
    hands: Object.fromEntries(players.map((player, seat) => [player, hands[seat]])),
    drafts: Object.fromEntries(players.map((player) => [player, { top: [], bottom: [], submitted: false }])),
    deck,
    fifthDealt: false,
    arrangeMs: settings.arrange_seconds * 1000,
    showdownMs: settings.showdown_seconds * 1000,
    bettingMs: settings.betting_seconds * 1000,
    bankerAskMs: settings.banker_ask_seconds * 1000,
  };

  const game = await one(tx, `INSERT INTO boogyi_games(room_id, status, bet_min, bet_max, banker_user_id,
      private_state, phase_deadline_ms)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    RETURNING id, room_id, status, bet_min, bet_max, banker_user_id, phase_deadline_ms, showdown_until_ms`,
  [roomId, status, betMin, betMax, bankerUserId, JSON.stringify(state), deadlineMs]);

  for (const [seat, player] of players.entries()) {
    if (bots.includes(player)) await fundBoogyiBot(tx, { gameId: game.id, userId: player, amount: hold });
    if (hold > 0) {
      await applyGamePoints(tx, player, -hold, 'bet', { note: `ဘူကြီး game ${game.id}: stake held` });
    }
    const wantBanker = soloHuman && bots.includes(player) ? 1 : null;
    await tx.execute({
      sql: `INSERT INTO boogyi_game_seats(game_id, user_id, seat, reserved, want_banker) VALUES (?, ?, ?, ?, ?)`,
      args: [game.id, player, seat, hold, wantBanker],
    });
  }

  // Bots auto-bet min when starting in betting phase (banker bot bets 0).
  if (soloHuman) {
    for (const bot of state.bots) {
      const botBet = Number(bot) === Number(bankerUserId) ? 0 : betMin;
      await tx.execute({ sql: 'UPDATE boogyi_game_seats SET bet = ? WHERE game_id = ? AND user_id = ?',
        args: [botBet, game.id, bot] });
    }
  }

  return { game, state };
}

// ---------------------------------------------------------------- banker ask

export async function setBoogyiBankerWant(tx, { gameId, userId, want, now = Date.now() }) {
  const game = await loadGame(tx, gameId);
  if (game.status !== 'banker_ask') throw badRequest('ဒိုင် မေးခွန်း အဆင့် မဟုတ်ပါ');
  const state = parse(game.private_state);
  if (!state.order.includes(userId)) throw forbidden('ဤပွဲတွင် မပါဝင်ပါ');
  if ((state.bots ?? []).includes(userId)) throw badRequest('Bot မဟုတ်သော ကစားသမားသာ ဒိုင်တောင်းနိုင်သည်');
  await tx.execute({ sql: 'UPDATE boogyi_game_seats SET want_banker = ? WHERE game_id = ? AND user_id = ?',
    args: [want ? 1 : 0, gameId, userId] });
  await advanceBoogyiGame(tx, gameId, now);
  return loadPublic(tx, gameId, userId, now);
}

// ---------------------------------------------------------------- betting

export async function placeBoogyiBet(tx, { gameId, userId, bet, now = Date.now() }) {
  const game = await loadGame(tx, gameId);
  if (game.status !== 'betting') throw badRequest('လောင်းကြေး အဆင့် မဟုတ်ပါ');
  const state = parse(game.private_state);
  if (!state.order.includes(userId)) throw forbidden('ဤပွဲတွင် မပါဝင်ပါ');
  // Banker does not place a player bet against themselves.
  if (Number(game.banker_user_id) === Number(userId)) {
    await tx.execute({ sql: 'UPDATE boogyi_game_seats SET bet = 0 WHERE game_id = ? AND user_id = ?',
      args: [gameId, userId] });
  } else {
    if (!Number.isSafeInteger(bet) || bet < Number(game.bet_min) || bet > Number(game.bet_max)) {
      throw badRequest(`လောင်းငွေသည် ${game.bet_min} မှ ${game.bet_max} အတွင်း ဖြစ်ရမည်`);
    }
    await tx.execute({ sql: 'UPDATE boogyi_game_seats SET bet = ? WHERE game_id = ? AND user_id = ?',
      args: [bet, gameId, userId] });
  }
  await advanceBoogyiGame(tx, gameId, now);
  return loadPublic(tx, gameId, userId, now);
}

// ---------------------------------------------------------------- arrange

export async function arrangeBoogyi(tx, { gameId, userId, top, bottom, submit = false, now = Date.now() }) {
  const game = await loadGame(tx, gameId);
  if (game.status !== 'arranging') throw badRequest('ဖဲစီသော အဆင့် မဟုတ်ပါ');
  const state = parse(game.private_state);
  if (!state.order.includes(userId)) throw forbidden('ဤပွဲတွင် မပါဝင်ပါ');
  if (!fifthDealt(state)) throw badRequest('၅ ချပ် မဝေရသေးပါ');
  const hand = state.hands[userId];
  if (!Array.isArray(top) || top.length !== 2 || !Array.isArray(bottom) || bottom.length !== 3) {
    throw badRequest('အပေါ် ၂ချပ်၊ အောက် ၃ချပ် လိုပါသည်');
  }
  if (!isPermutationOf([...top, ...bottom], hand)) throw badRequest('မိမိဖဲ မဟုတ်ပါ');
  const draft = { top, bottom, submitted: Boolean(submit) };
  state.drafts[userId] = draft;
  await saveState(tx, gameId, state);
  if (submit) {
    const read = readHand(top, bottom);
    await tx.execute({
      sql: `UPDATE boogyi_game_seats SET submitted = 1, top_json = ?, bottom_json = ?,
        valid_bottom = ?, poke = ?, doubled = ? WHERE game_id = ? AND user_id = ?`,
      args: [JSON.stringify(top), JSON.stringify(bottom), read.valid ? 1 : 0, read.poke, read.doubled ? 1 : 0, gameId, userId],
    });
  }
  await advanceBoogyiGame(tx, gameId, now);
  return loadPublic(tx, gameId, userId, now);
}

// ---------------------------------------------------------------- advance / phase machine

export async function advanceBoogyiGame(tx, gameId, now = Date.now()) {
  const game = await loadGame(tx, gameId);
  if (game.status === 'settled') return game;
  const state = parse(game.private_state);
  const seats = await all(tx, 'SELECT * FROM boogyi_game_seats WHERE game_id = ?', [gameId]);
  const bots = state.bots ?? [];
  const deadline = game.phase_deadline_ms === null ? null : Number(game.phase_deadline_ms);
  const timedOut = deadline !== null && now >= deadline;

  if (game.status === 'banker_ask') {
    // Bots decline banker by default (human may want it); solo case already skipped this phase.
    for (const bot of bots) {
      const row = seats.find((s) => Number(s.user_id) === bot);
      if (row && row.want_banker === null) {
        await tx.execute({ sql: 'UPDATE boogyi_game_seats SET want_banker = 0 WHERE game_id = ? AND user_id = ?',
          args: [gameId, bot] });
      }
    }
    const refreshed = await all(tx, 'SELECT * FROM boogyi_game_seats WHERE game_id = ?', [gameId]);
    const pending = refreshed.filter((s) => s.want_banker === null && !bots.includes(Number(s.user_id)));
    if (pending.length === 0 || timedOut) {
      for (const row of pending) {
        await tx.execute({ sql: 'UPDATE boogyi_game_seats SET want_banker = 0 WHERE game_id = ? AND user_id = ?',
          args: [gameId, row.user_id] });
      }
      // Move to betting; banker still auto-picked after 5th card.
      await tx.execute({
        sql: `UPDATE boogyi_games SET status = 'betting', phase_deadline_ms = ? WHERE id = ?`,
        args: [now + (state.bettingMs ?? 20000), gameId],
      });
      // Bots place min bet immediately.
      const betMin = Number(game.bet_min);
      for (const bot of bots) {
        await tx.execute({ sql: 'UPDATE boogyi_game_seats SET bet = ? WHERE game_id = ? AND user_id = ? AND bet IS NULL',
          args: [betMin, gameId, bot] });
      }
    }
    return loadGame(tx, gameId);
  }

  if (game.status === 'betting') {
    const refreshed = await all(tx, 'SELECT * FROM boogyi_game_seats WHERE game_id = ?', [gameId]);
    // Anyone without a bet yet (except eventual banker who may still be unknown): require bet.
    const humansPending = refreshed.filter((s) => s.bet === null && !bots.includes(Number(s.user_id)));
    if (humansPending.length === 0 || timedOut) {
      const betMin = Number(game.bet_min);
      for (const row of humansPending) {
        await tx.execute({ sql: 'UPDATE boogyi_game_seats SET bet = ? WHERE game_id = ? AND user_id = ?',
          args: [betMin, gameId, row.user_id] });
      }
      // Deal 5th card and enter arrange.
      const orderedHands = state.order.map((id) => state.hands[id]);
      const { hands: withFifth, deck } = dealFifth(orderedHands, state.deck);
      state.hands = Object.fromEntries(state.order.map((id, i) => [id, withFifth[i]]));
      state.deck = deck;
      state.fifthDealt = true;
      // Bots auto-arrange now.
      for (const bot of bots) {
        const arranged = arrangeBoogyiHand(state.hands[bot]);
        state.drafts[bot] = { top: arranged.top, bottom: arranged.bottom, submitted: true };
        await tx.execute({
          sql: `UPDATE boogyi_game_seats SET submitted = 1, auto_arranged = 1, top_json = ?, bottom_json = ?,
            valid_bottom = ?, poke = ?, doubled = ?, bet = COALESCE(bet, ?) WHERE game_id = ? AND user_id = ?`,
          args: [
            JSON.stringify(arranged.top), JSON.stringify(arranged.bottom),
            arranged.valid ? 1 : 0, arranged.poke, arranged.doubled ? 1 : 0,
            betMin, gameId, bot,
          ],
        });
      }
      await saveState(tx, gameId, state);
      await tx.execute({
        sql: `UPDATE boogyi_games SET status = 'arranging', phase_deadline_ms = ? WHERE id = ?`,
        args: [now + (state.arrangeMs ?? 30000), gameId],
      });
    }
    return loadGame(tx, gameId);
  }

  if (game.status === 'arranging') {
    const refreshed = await all(tx, 'SELECT * FROM boogyi_game_seats WHERE game_id = ?', [gameId]);
    const pending = refreshed.filter((s) => Number(s.submitted) !== 1);
    if (pending.length === 0 || timedOut) {
      for (const row of pending) {
        const id = Number(row.user_id);
        const arranged = autoArrange(state.hands[id]);
        state.drafts[id] = { top: arranged.top, bottom: arranged.bottom, submitted: true };
        await tx.execute({
          sql: `UPDATE boogyi_game_seats SET submitted = 1, auto_arranged = 1, top_json = ?, bottom_json = ?,
            valid_bottom = ?, poke = ?, doubled = ? WHERE game_id = ? AND user_id = ?`,
          args: [
            JSON.stringify(arranged.top), JSON.stringify(arranged.bottom),
            arranged.valid ? 1 : 0, arranged.poke, arranged.doubled ? 1 : 0, gameId, id,
          ],
        });
      }
      await saveState(tx, gameId, state);
      await pickBankerAndSettle(tx, gameId, state, now);
    }
    return loadGame(tx, gameId);
  }

  if (game.status === 'showdown') {
    const until = game.showdown_until_ms === null ? null : Number(game.showdown_until_ms);
    if (until !== null && now >= until) {
      // Soft settle marker only — money already moved at lock. Keep showdown until client closes.
    }
  }
  return game;
}

async function pickBankerAndSettle(tx, gameId, state, now) {
  const game = await loadGame(tx, gameId);
  const seats = await all(tx, 'SELECT * FROM boogyi_game_seats WHERE game_id = ?', [gameId]);
  const bots = state.bots ?? [];
  let bankerId = game.banker_user_id === null ? null : Number(game.banker_user_id);

  if (bankerId === null) {
    const volunteers = seats.filter((s) => Number(s.want_banker) === 1).map((s) => Number(s.user_id));
    const pool = volunteers.length > 0 ? volunteers : state.order.filter((id) => !bots.includes(id));
    const candidates = pool.length > 0 ? pool : state.order;
    let best = candidates[0];
    let bestChip = -1;
    for (const id of candidates) {
      const chip = await gamePointBalance(tx, id) + Number(seats.find((s) => Number(s.user_id) === id)?.reserved ?? 0);
      if (chip > bestChip) { bestChip = chip; best = id; }
    }
    bankerId = best;
  }

  await tx.execute({ sql: 'UPDATE boogyi_games SET banker_user_id = ? WHERE id = ?', args: [bankerId, gameId] });
  // Banker's own bet cleared.
  await tx.execute({ sql: 'UPDATE boogyi_game_seats SET bet = 0 WHERE game_id = ? AND user_id = ?',
    args: [gameId, bankerId] });

  const bankerSeat = seats.find((s) => Number(s.user_id) === bankerId);
  const bankerHand = {
    top: parse(bankerSeat.top_json) ?? state.drafts[bankerId].top,
    bottom: parse(bankerSeat.bottom_json) ?? state.drafts[bankerId].bottom,
  };

  const deltas = Object.fromEntries(state.order.map((id) => [id, 0]));
  for (const seat of seats) {
    const id = Number(seat.user_id);
    if (id === bankerId) continue;
    const bet = Number(seat.bet ?? game.bet_min);
    const playerHand = {
      top: parse(seat.top_json) ?? state.drafts[id].top,
      bottom: parse(seat.bottom_json) ?? state.drafts[id].bottom,
    };
    const result = settleVsBanker(playerHand, bankerHand, bet);
    deltas[id] += result.amount;
    deltas[bankerId] -= result.amount;
  }

  for (const id of state.order) {
    const reserved = Number(seats.find((s) => Number(s.user_id) === id)?.reserved ?? 0);
    const delta = deltas[id];
    const back = reserved + delta;
    if (back !== 0) {
      await applyGamePoints(tx, id, back, delta >= 0 ? 'win' : 'refund',
        { note: `ဘူကြီး game ${gameId}: settle delta ${delta}` });
    }
    await tx.execute({ sql: 'UPDATE boogyi_game_seats SET delta = ? WHERE game_id = ? AND user_id = ?',
      args: [delta, gameId, id] });
    if (bots.includes(id)) await returnBoogyiBot(tx, { gameId, userId: id });
  }

  const showdownMs = state.showdownMs ?? 8000;
  await tx.execute({
    sql: `UPDATE boogyi_games SET status = 'showdown', phase_deadline_ms = NULL, showdown_until_ms = ?,
      settled_at = datetime('now') WHERE id = ?`,
    args: [now + showdownMs, gameId],
  });
}

export async function closeBoogyiResult(tx, { gameId, userId, startNext = false, now = Date.now() }) {
  const game = await loadGame(tx, gameId);
  if (game.status !== 'showdown' && game.status !== 'settled') throw badRequest('ရလဒ် မရှိသေးပါ');
  if (game.status === 'showdown') {
    await tx.execute({ sql: `UPDATE boogyi_games SET status = 'settled' WHERE id = ?`, args: [gameId] });
  }
  if (!startNext) return { ok: true, started: false };
  const roomId = Number(game.room_id);
  const member = await one(tx, 'SELECT user_id FROM boogyi_room_members WHERE room_id = ? AND user_id = ?',
    [roomId, userId]);
  if (!member) throw forbidden('ဤစားပွဲတွင် ထိုင်ထားသူသာ ပွဲသစ် စနိုင်သည်');
  const started = await startBoogyiGame(tx, { roomId, userId, now });
  return { ok: true, started: true, game: started.game };
}

export async function boogyiGameResult(tx, gameId) {
  const game = await one(tx, `SELECT id, room_id, status, bet_min, bet_max, banker_user_id, settled_at, showdown_until_ms
    FROM boogyi_games WHERE id = ?`, [gameId]);
  if (!game) throw notFound('Game not found');
  const seats = await all(tx, `SELECT s.user_id, s.seat, s.bet, s.top_json, s.bottom_json, s.valid_bottom,
    s.poke, s.doubled, s.delta, s.auto_arranged, u.username, u.name, u.name_mm
    FROM boogyi_game_seats s JOIN users u ON u.id = s.user_id
    WHERE s.game_id = ? ORDER BY s.seat`, [gameId]);
  return {
    id: Number(game.id),
    room_id: Number(game.room_id),
    status: game.status,
    banker_user_id: game.banker_user_id === null ? null : Number(game.banker_user_id),
    showdown_until_ms: game.showdown_until_ms === null ? null : Number(game.showdown_until_ms),
    settled_at: game.settled_at,
    seats: seats.map((row) => ({
      user_id: Number(row.user_id),
      seat: Number(row.seat),
      username: row.username,
      name: row.name,
      name_mm: row.name_mm,
      bet: row.bet === null ? null : Number(row.bet),
      top: parse(row.top_json),
      bottom: parse(row.bottom_json),
      valid_bottom: row.valid_bottom === null ? null : Number(row.valid_bottom) === 1,
      poke: row.poke === null ? null : Number(row.poke),
      doubled: row.doubled === null ? null : Number(row.doubled) === 1,
      delta: row.delta === null ? null : Number(row.delta),
      auto_arranged: Number(row.auto_arranged) === 1,
      is_banker: Number(row.user_id) === Number(game.banker_user_id),
    })),
  };
}

// ---------------------------------------------------------------- helpers

async function loadGame(tx, gameId) {
  const game = await one(tx, `SELECT id, room_id, status, bet_min, bet_max, banker_user_id, private_state,
    phase_deadline_ms, showdown_until_ms FROM boogyi_games WHERE id = ?`, [gameId]);
  if (!game) throw notFound('Game not found');
  return game;
}

async function loadPublic(tx, gameId, userId, now = Date.now()) {
  const game = await loadGame(tx, gameId);
  const state = parse(game.private_state);
  const seats = await all(tx, 'SELECT * FROM boogyi_game_seats WHERE game_id = ?', [gameId]);
  return publicBoogyiGame(game, state, seats, userId, { now });
}

export async function getPublicBoogyiGame(tx, gameId, userId, now = Date.now()) {
  await advanceBoogyiGame(tx, gameId, now).catch(() => null);
  return loadPublic(tx, gameId, userId, now);
}

// Re-export for tests
export { compareHands, settleVsBanker, poke, isDoubled, readHand };
