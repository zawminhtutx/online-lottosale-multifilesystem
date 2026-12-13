import { all, one } from '../db.js';
import { requirePrivateRoomTime } from './private-room-rent.js';
import { badRequest, forbidden, notFound } from '../errors.js';
import { applyGamePoints, gamePointBalance } from './game-points.js';
import {
  ascending, beats, dealHands, handHolds, openingSeat, readPlay, removeCards, sameCard,
} from './big2-cards.js';
import { houseFee, maximumLoss, settleGame } from './big2-settlement.js';
import { big2Settings } from './big2-settings.js';
import { big2BotIds, chooseBig2Play, fundBig2Bot, returnBig2Bot } from './big2-bot.js';
import { creditShanHouseFee } from './shan-house-wallet.js';

// A game of Big 2, from the deal to the settlement. The caller owns the write transaction.
//
// private_state is never served as it stands: a player is shown their own hand and everybody else's
// count (publicGame below). It holds
//
//   order         the user ids in seat order, which is the order of play;
//   hands         each player's cards;
//   table         the play that has to be beaten — { userId, cards } — or null when the table is
//                 clear and whoever is on turn may lead anything;
//   passed        who has passed since the table was last led to;
//   turnUserId    whose move it is, and turnDeadlineMs when it stops being theirs;
//   turnMs        the window the game was dealt with, so the admin changing it never shortens a
//                 move already under way;
//   plays         what has been played, newest last, for the table to show;
//   trick         the plays since the table was last led to, in the order they were made, so the
//                 table can lay them out side by side rather than one over another;
//   botFor        the seats a bot is standing in for: a player who walked out of a game, or whose
//                 window ran out because their phone is no longer answering. The bot plays their
//                 hand until they are back, and the game is still theirs — their own stake, their
//                 own win or loss (resumeBig2Seat below).

const LAST_PLAYS = 8;

const nextSeat = (order, userId) => order[(order.indexOf(userId) + 1) % order.length];

// Who moves next, skipping whoever has passed since the table was last led to. When everybody else
// has passed the table is cleared and the player who led it may lead again — the game's own way of
// saying a trick is over.
function advanceTurn(state, now) {
  const stillIn = state.order.filter((userId) => !state.passed.includes(userId) && state.hands[userId].length > 0);
  if (stillIn.length <= 1) {
    state.table = null;
    state.passed = [];
    state.trick = []; // a new trick: the cards of the last one are off the table
    state.turnUserId = stillIn[0] ?? state.order.find((userId) => state.hands[userId].length > 0);
  } else {
    let candidate = nextSeat(state.order, state.turnUserId);
    while (state.passed.includes(candidate) || state.hands[candidate].length === 0) candidate = nextSeat(state.order, candidate);
    state.turnUserId = candidate;
  }
  state.turnDeadlineMs = now + state.turnMs;
}

export function publicGame(state, game, userId) {
  const mine = state.hands[userId] ?? null;
  return {
    id: game.id,
    room_id: game.room_id,
    status: game.status,
    per_card: Number(game.per_card),
    base_stake: Number(game.base_stake),
    settle_all: Number(game.settle_all) === 1,
    fee_percent: Number(game.fee_percent),
    turn_user_id: state.turnUserId ?? null,
    turn_deadline_ms: state.turnDeadlineMs ?? null,
    server_now_ms: Date.now(),
    table: state.table ? { user_id: state.table.userId, cards: state.table.cards } : null,
    passed: state.passed ?? [],
    plays: (state.plays ?? []).slice(-LAST_PLAYS),
    // This trick's plays in the order they were made: the table lays them out beside each other,
    // so a play never hides the one before it (online-mobile/lib/screens/big2_table.dart).
    trick: state.trick ?? (state.table ? [{ user_id: state.table.userId, cards: state.table.cards }] : []),
    players: state.order.map((id) => ({
      user_id: id,
      cards_left: state.hands[id].length,
      passed: (state.passed ?? []).includes(id),
      // A bot is standing in for this seat: its player left the game or stopped answering.
      bot_played: (state.botFor ?? []).includes(id),
    })),
    my_cards: mine ? ascending(mine) : [],
    my_turn: state.turnUserId === userId,
    my_seat_bot_played: (state.botFor ?? []).includes(userId),
    // The card this player's play has to contain, when one does: the ၃ ဒေါင့် opens the game. The
    // table offers its ဖဲရွေး buttons around it (online-mobile/lib/screens/big2_plays.dart).
    must_include: state.turnUserId === userId ? mustOpenWith(state) : null,
  };
}

// ---------------------------------------------------------------- dealing

// Deals a game at a table. Everybody seated is dealt in and has the worst the game can cost held
// out of their wallet first, so nobody plays a hand they cannot pay for; what is left of the hold
// is given back when the game settles.
export async function startBig2Game(tx, { roomId, userId }) {
  await requirePrivateRoomTime(tx, 'big2', roomId);
  const room = await one(tx, `SELECT id, owner_id, kind, seats, per_card, base_stake, settle_all
    FROM big2_rooms WHERE id = ? AND status = 'open'`, [roomId]);
  if (!room) throw notFound('Room not found');
  const seated = await all(tx, `SELECT m.user_id FROM big2_room_members m JOIN users u ON u.id = m.user_id
    WHERE m.room_id = ? AND u.status = 'active' ORDER BY m.joined_at, m.user_id`, [roomId]);
  const players = seated.map((row) => Number(row.user_id));
  if (!players.includes(userId)) throw forbidden('ဤစားပွဲတွင် ထိုင်ထားသူသာ ပွဲစနိုင်သည်');
  // A player's own table is started by whoever opened it; at the house's table anybody seated may.
  if (room.kind === 'private' && Number(room.owner_id) !== userId) throw forbidden('ကစားခန်း ဖွင့်ထားသူသာ ပွဲစနိုင်သည်');
  if (players.length < 2) throw badRequest('ကစားသမား အနည်းဆုံး ၂ ဦး လိုပါသည်');
  if (await one(tx, `SELECT id FROM big2_games WHERE room_id = ? AND status = 'playing'`, [roomId])) {
    throw badRequest('ပွဲ ကစားနေပါသည်');
  }

  const settings = await big2Settings(tx);
  // Public tables deal from current admin settings; private tables keep the room stakes.
  // Copied onto the game row so a mid-hand settings change cannot rewrite a live game.
  const publicTable = room.kind === 'public';
  const perCard = publicTable ? settings.per_card : Number(room.per_card);
  const baseStake = publicTable ? settings.base_stake : Number(room.base_stake);
  const settleAll = publicTable ? settings.settle_all : Number(room.settle_all) === 1;
  const hold = maximumLoss({ players: players.length, perCard, baseStake, settleAll });
  // A player has to have the worst the game can cost; the house's own bots are funded out of the
  // house wallet when the cards come out, below (services/big2-bot.js).
  const bots = await big2BotIds(tx);
  if (!players.some((player) => !bots.includes(player))) throw badRequest('အနည်းဆုံး ကစားသမား တစ်ဦး လိုပါသည်');
  for (const player of players) {
    if (bots.includes(player)) continue;
    const balance = await gamePointBalance(tx, player);
    if (balance < hold) throw badRequest(`ကစားသမားတစ်ဦး၏ ပွိုင့် မလုံလောက်ပါ — တစ်ဦးလျှင် ${hold} point လိုသည်`);
  }

  const hands = dealHands(players.length);
  const state = {
    order: players,
    hands: Object.fromEntries(players.map((player, seat) => [player, hands[seat]])),
    table: null,
    passed: [],
    plays: [],
    trick: [],
    botFor: [],
    turnMs: settings.turn_seconds * 1000,
    // Whoever holds ၃ ဒေါင့် opens the game; where it was not dealt, the lowest card in play does.
    turnUserId: players[openingSeat(hands)],
    turnDeadlineMs: Date.now() + settings.turn_seconds * 1000,
    openingPlay: true,
  };
  const game = await one(tx, `INSERT INTO big2_games(room_id, per_card, base_stake, settle_all, fee_percent, private_state)
    VALUES (?, ?, ?, ?, ?, ?) RETURNING id, room_id, status, per_card, base_stake, settle_all, fee_percent`,
    [roomId, perCard, baseStake, settleAll ? 1 : 0, settings.fee_percent, JSON.stringify(state)]);
  for (const [seat, player] of players.entries()) {
    if (bots.includes(player)) await fundBig2Bot(tx, { gameId: game.id, userId: player, amount: hold });
    await applyGamePoints(tx, player, -hold, 'bet', { note: `Big 2 game ${game.id}: stake held` });
    await tx.execute({ sql: 'INSERT INTO big2_game_seats(game_id, user_id, seat, reserved) VALUES (?, ?, ?, ?)',
      args: [game.id, player, seat, hold] });
  }
  return { game, state };
}

// ---------------------------------------------------------------- playing

async function loadPlaying(tx, gameId) {
  const game = await one(tx, `SELECT id, room_id, status, per_card, base_stake, settle_all, fee_percent, private_state
    FROM big2_games WHERE id = ? AND status = 'playing'`, [gameId]);
  if (!game) {
    const row = await one(tx, 'SELECT id, status FROM big2_games WHERE id = ?', [gameId]);
    if (row) throw badRequest('ဤပွဲ ပြီးသွားပါပြီ');
    throw notFound('Game not found');
  }
  return { game, state: JSON.parse(game.private_state) };
}

const saveState = (tx, gameId, state) =>
  tx.execute({ sql: 'UPDATE big2_games SET private_state = ? WHERE id = ?', args: [JSON.stringify(state), gameId] });

// The cards a player must include in the opening play of a game: the ၃ ဒေါင့်, when it was dealt.
const mustOpenWith = (state) => {
  if (!state.openingPlay) return null;
  const hand = state.hands[state.turnUserId] ?? [];
  const opening = hand.find((card) => card.rank === '3' && card.suit === 'diamonds');
  return opening ?? null;
};

// Plays cards. Refuses anything that is not a play of the game, does not beat what is on the table,
// or is not in the player's hand — the client is never trusted for any of it.
export async function playBig2Cards(tx, { gameId, userId, cards, now = Date.now(), asBot = false }) {
  const { game, state } = await loadPlaying(tx, gameId);
  if (!state.hands[userId]) throw forbidden('ဤပွဲတွင် မပါဝင်ပါ');
  if (state.turnUserId !== userId) throw badRequest('သင့်အလှည့် မဟုတ်ပါ');
  const play = readPlay(cards);
  if (!play) throw badRequest('ဤဖဲအစုံသည် ချနိုင်သော ပုံစံ မဟုတ်ပါ');
  if (!handHolds(state.hands[userId], cards)) throw badRequest('သင့်လက်ထဲတွင် မရှိသော ဖဲ ပါနေပါသည်');
  const table = state.table ? readPlay(state.table.cards) : null;
  if (!beats(play, table)) throw badRequest('စားပွဲပေါ်ရှိ ဖဲကို ဖိနိုင်သော ဖဲ ဖြစ်ရမည်');
  const opening = mustOpenWith(state);
  if (opening && !cards.some((card) => sameCard(card, opening))) throw badRequest('ပထမဆုံး ချရာတွင် ၃ ဒေါင့် ပါရမည်');

  state.hands[userId] = removeCards(state.hands[userId], cards);
  state.table = { userId, cards: play.cards };
  state.passed = [];
  state.plays = [...(state.plays ?? []), { user_id: userId, cards: play.cards, kind: play.kind }].slice(-LAST_PLAYS);
  state.trick = [...(state.trick ?? []), { user_id: userId, cards: play.cards, kind: play.kind }];
  state.openingPlay = false;
  // Playing is proof enough that the player is back: whatever was standing in for them stops.
  if (!asBot) state.botFor = (state.botFor ?? []).filter((id) => id !== userId);

  if (state.hands[userId].length === 0) {
    await saveState(tx, gameId, state);
    const settlement = await settleBig2Game(tx, { gameId, winnerId: userId });
    return { played: play, finished: true, settlement };
  }
  advanceTurn(state, now);
  await saveState(tx, gameId, state);
  return { played: play, finished: false, game, state };
}

// Passes. Nobody may pass to a clear table: whoever is on turn with nothing to beat has to play.
export async function passBig2(tx, { gameId, userId, now = Date.now(), asBot = false }) {
  const { state } = await loadPlaying(tx, gameId);
  if (!state.hands[userId]) throw forbidden('ဤပွဲတွင် မပါဝင်ပါ');
  if (state.turnUserId !== userId) throw badRequest('သင့်အလှည့် မဟုတ်ပါ');
  if (!state.table) throw badRequest('စားပွဲပေါ် ဖဲမရှိသဖြင့် ချရပါမည် — pass လုပ်လို့ မရပါ');
  state.passed = [...new Set([...state.passed, userId])];
  if (!asBot) state.botFor = (state.botFor ?? []).filter((id) => id !== userId);
  advanceTurn(state, now);
  await saveState(tx, gameId, state);
  return { passed: true };
}

// The table acts for a player who has let their window run out, so one chair cannot hold up a game:
// a bot takes the seat and plays its hand as its own (services/big2-bot.js). Every player's own view
// calls this, so the game moves on as soon as anybody looks at it (routes/big2.js).
export async function advanceBig2IfIdle(tx, gameId, now = Date.now()) {
  const { state } = await loadPlaying(tx, gameId);
  if (!Number.isSafeInteger(state.turnDeadlineMs) || now < state.turnDeadlineMs) return { acted: false };
  const userId = Number(state.turnUserId);
  if (!userId || !state.hands[userId]?.length) return { acted: false };
  if ((state.botFor ?? []).includes(userId)) return { acted: false }; // already stood in for
  // A seat that has let its window run out is a player who is not there: a phone put away, a line
  // dropped, an app closed. A bot stands in for them from here, and plays their hand as its own
  // until they are back (advanceBig2Bots takes the move itself, and resumeBig2Seat hands it back).
  state.botFor = [...new Set([...(state.botFor ?? []), userId])];
  await saveState(tx, gameId, state);
  return { acted: true, action: 'bot_stands_in', userId };
}

// Puts a bot in a seat: the player walked out of the game, or let their window run out. Marking it
// is all there is to do — the bot takes the moves from advanceBig2Bots, as it does its own.
export async function standInForBig2Seat(tx, gameId, userId) {
  const game = await one(tx, `SELECT id, private_state FROM big2_games WHERE id = ? AND status = 'playing'`, [gameId]);
  if (!game) return { stood_in: false };
  const state = JSON.parse(game.private_state);
  if (!state.hands[Number(userId)]) return { stood_in: false };
  state.botFor = [...new Set([...(state.botFor ?? []), Number(userId)])];
  await saveState(tx, gameId, state);
  return { stood_in: true };
}

// The player takes their seat back: whatever was standing in for it stops, and the next move is
// theirs with a fresh window to make it in.
//
// This is asked for — the ပြန်ကစားမည် button — rather than taken from their app reading the table.
// A phone left on a table polls the game every second and a half, so reading it is no proof that
// anybody is there; doing something is. A player who has logged out or walked away never asks, and
// the bot plays their hand out (routes/big2.js).
export async function resumeBig2Seat(tx, gameId, userId) {
  const game = await one(tx, `SELECT id, private_state FROM big2_games WHERE id = ? AND status = 'playing'`, [gameId]);
  if (!game) return { resumed: false };
  const state = JSON.parse(game.private_state);
  if (!(state.botFor ?? []).includes(Number(userId))) return { resumed: false };
  state.botFor = state.botFor.filter((id) => id !== Number(userId));
  // The window starts again where it is their move, so they are not taken over the same second.
  if (Number(state.turnUserId) === Number(userId)) state.turnDeadlineMs = Date.now() + state.turnMs;
  await saveState(tx, gameId, state);
  return { resumed: true };
}

// The house's bots take their moves here. Every player's own view of the table calls this, as it
// calls the idle sweep, so a bot answers within the second of the move before it and a game between
// one player and three bots runs itself (routes/big2.js).
export async function advanceBig2Bots(tx, gameId, now = Date.now()) {
  const bots = await big2BotIds(tx);
  let moves = 0;
  // A whole game is 52 cards and the passes between them; the guard is only against a bug.
  for (let step = 0; step < 200; step += 1) {
    const game = await one(tx, `SELECT id, private_state FROM big2_games WHERE id = ? AND status = 'playing'`, [gameId]);
    if (!game) break; // the last card was played and the game settled
    const state = JSON.parse(game.private_state);
    const turn = Number(state.turnUserId);
    const stoodIn = (state.botFor ?? []).includes(turn);
    if (!turn || !(bots.includes(turn) || stoodIn) || !state.hands[turn]?.length) break;
    const cards = chooseBig2Play(state.hands[turn], state.table?.cards ?? null, { mustInclude: mustOpenWith(state) });
    if (cards) await playBig2Cards(tx, { gameId, userId: turn, cards, now, asBot: true });
    else await passBig2(tx, { gameId, userId: turn, now, asBot: true });
    moves += 1;
  }
  return { moves };
}

// ---------------------------------------------------------------- settling

// Settles a finished game: every seat's hold comes back, the players settle with each other out of
// it, and the house takes its cut of what anybody won. The deltas sum to nought before the fee, so
// the game moves money between the players and creates none (services/big2-settlement.js).
export async function settleBig2Game(tx, { gameId, winnerId }) {
  const game = await one(tx, `SELECT id, room_id, per_card, base_stake, settle_all, fee_percent, private_state
    FROM big2_games WHERE id = ? AND status = 'playing'`, [gameId]);
  if (!game) throw notFound('Game not found');
  const state = JSON.parse(game.private_state);
  const seats = await all(tx, 'SELECT user_id, seat, reserved FROM big2_game_seats WHERE game_id = ? ORDER BY seat', [gameId]);
  const results = settleGame({
    seats: seats.map((row) => ({ userId: Number(row.user_id), cardsLeft: state.hands[Number(row.user_id)].length })),
    perCard: Number(game.per_card),
    baseStake: Number(game.base_stake),
    settleAll: Number(game.settle_all) === 1,
  });
  // The house only takes a cut it can record: without the house ledger there is nowhere to put it,
  // and points taken off a player's winnings have to land somewhere (services/shan-house-wallet.js).
  const ledger = await one(tx, "SELECT key FROM settings WHERE key = 'shan_house_ledger_enabled' AND value = '1'");
  const feePercent = ledger ? Number(game.fee_percent) : 0;
  const bots = await big2BotIds(tx);
  const settled = [];
  for (const result of results) {
    const reserved = Number(seats.find((row) => Number(row.user_id) === result.userId).reserved);
    // The cut is a share of the pot the winner collected, and of nothing else: what the players win
    // off each other's cards is between them (services/big2-settlement.js).
    const fee = houseFee(result.pot, feePercent);
    // Back comes what was held, plus or minus the game, less the house's cut of the pot.
    const back = reserved + result.delta - fee;
    if (back > 0) {
      await applyGamePoints(tx, result.userId, back, result.delta > 0 ? 'win' : 'refund',
        { note: `Big 2 game ${gameId}: ${result.delta >= 0 ? 'won' : 'lost'} ${Math.abs(result.delta)}; fee ${fee}` });
    }
    if (fee > 0) {
      await creditShanHouseFee(tx, { amount: fee, requestId: `big2_game_fee_${gameId}_user_${result.userId}`,
        note: `Big 2 game ${gameId} fee from ${result.userId}` });
    }
    await tx.execute({ sql: `UPDATE big2_game_seats SET cards_left = ?, penalty = ?, delta = ?, fee = ?
      WHERE game_id = ? AND user_id = ?`, args: [result.cardsLeft, result.penalty, result.delta, fee, gameId, result.userId] });
    // A bot is the house: whatever it is left holding goes back there, so the house has won or lost
    // exactly what its bot did and the bot's wallet is nought again (services/big2-bot.js).
    if (bots.includes(result.userId)) await returnBig2Bot(tx, { gameId, userId: result.userId });
    settled.push({ ...result, fee, returned: back });
  }
  await tx.execute({ sql: `UPDATE big2_games SET status = 'settled', winner_user_id = ?, settled_at = datetime('now') WHERE id = ?`,
    args: [winnerId, gameId] });
  // A seat a bot had to stand in for belonged to somebody who was not there: now the game is over
  // and settled to them, they leave the table rather than being dealt into the next one. The
  // house's own bots keep their seats — the table is theirs to hold (services/big2-bot.js).
  const away = (state.botFor ?? []).filter((id) => !bots.includes(Number(id)));
  for (const userId of away) {
    await tx.execute({ sql: 'DELETE FROM big2_room_members WHERE room_id = ? AND user_id = ?', args: [game.room_id, userId] });
  }
  return { gameId, winner_user_id: winnerId, seats: settled, left: away };
}

// What a finished game did, for the table to show afterwards and for a player to read back.
export async function big2GameResult(tx, gameId) {
  const game = await one(tx, `SELECT id, room_id, status, winner_user_id, per_card, base_stake, settle_all, fee_percent, settled_at
    FROM big2_games WHERE id = ?`, [gameId]);
  if (!game) return null;
  const seats = await all(tx, `SELECT s.user_id, s.seat, s.cards_left, s.penalty, s.delta, s.fee, u.username, u.name, u.name_mm
    FROM big2_game_seats s JOIN users u ON u.id = s.user_id WHERE s.game_id = ? ORDER BY s.seat`, [gameId]);
  return { ...game, settle_all: Number(game.settle_all) === 1, seats };
}
