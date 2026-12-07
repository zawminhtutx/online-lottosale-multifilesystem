import { Router } from 'express';
import { z } from 'zod';
import { all, db, one } from '../db.js';
import { requireRole } from '../auth.js';
import { notFound } from '../errors.js';
import { nextBanker } from '../services/shan-rotation.js';
import { bankerDoEndsHand, canBankerDraw, isDo, playerActions } from '../services/shan-actions.js';

// "ဒိုပြီ" is announced for a hand that stands on the cards it was dealt — a natural eight or nine,
// or one of the agreed blackjacks. A hand that got there on its third card wins the same way but is
// not announced, so the table shows the shout only where the players expect it.
const isDealtDo = (cards) => Array.isArray(cards) && cards.length === 2 && isDo(cards);
import { shanTurnFees } from '../services/shan-fees.js';
import { localBotBettingDeadline } from '../services/shan-local-clock.js';
import { config } from '../config.js';
import { onlineShanEnabled } from '../services/shan-online-public.js';
import { cashoutFeePercent, gamePointBalance, shanPointsGameReady } from '../services/game-points.js';
import { turnMinimumBetPercent } from '../services/shan-bet-policy.js';
import { minimumBet } from '../services/shan-settlement.js';
import { roomBankerBankroll } from '../services/shan-room.js';

export const router = Router();

async function gameEnabled(_req, _res, next) {
  const local = process.env.SHAN_LOCAL_GAME === '1' && process.env.NODE_ENV !== 'production' && config.dbUrl.startsWith('file:');
  if ((local && await shanPointsGameReady(db)) || await onlineShanEnabled(db)) return next();
  next(notFound());
}

function resultOf(row) {
  if (!row) return null;
  const { settled_banker_cards: banker, settled_player_cards: player, ...result } = row;
  const bankerCards = banker ? JSON.parse(banker) : [];
  const playerCards = player ? JSON.parse(player) : [];
  return { ...result, banker_cards: bankerCards, player_cards: playerCards, banker_do: isDealtDo(bankerCards), player_do: isDealtDo(playerCards) };
}

router.get('/rooms/:roomId/game', requireRole('user', 'agent', 'master'), gameEnabled, async (req, res) => {
  const roomId = z.coerce.number().int().positive().parse(req.params.roomId);
  const member = await one(db, `SELECT r.id, m.wait_for_hand_id FROM shan_rooms r JOIN shan_room_members m ON m.room_id = r.id
    WHERE r.id = ? AND r.status = 'open' AND m.user_id = ?`, [roomId, req.user.id]);
  if (!member) throw notFound('Room not found');
  // The viewer's own purse rides along with the table. A phone at a live hand reads this view every
  // second: asking the wallet separately doubled that for a number the table itself can carry, and
  // left the two a round trip out of step with each other.
  const [gamePoints, cashoutFee] = await Promise.all([gamePointBalance(db, req.user.id), cashoutFeePercent(db)]);
  const purse = { game_point_balance: gamePoints, cashout_fee_percent: cashoutFee };
  const lastResult = resultOf(await one(db, `SELECT b.hand_id, b.stake, b.status, b.outcome, b.multiplier, b.payout, b.fee,
      b.settled_banker_cards, b.settled_player_cards FROM shan_bets b JOIN shan_hands h ON h.id = b.hand_id
      JOIN shan_banker_turns t ON t.id = h.turn_id WHERE t.room_id = ? AND b.user_id = ? AND b.status = 'settled'
      ORDER BY b.id DESC LIMIT 1`, [roomId, req.user.id]));
  // Multi-player hands become visible only after the whole hand settles.
  // The remaining deck and hands still in play never leave the server.
  const recentHands = await all(db, `SELECT h.private_state, h.status, t.banker_user_id FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id
    WHERE t.room_id = ? ORDER BY h.id DESC LIMIT 2`, [roomId]);
  const catchEvents = recentHands.reverse().flatMap((row) => (JSON.parse(row.private_state).catchEvents ?? []).map((event) => ({
    id: event.id, hand_id: event.hand_id, user_id: event.user_id, outcome: event.outcome, caught: event.caught !== false,
    banker_user_id: row.banker_user_id,
    single_opponent: event.single_opponent === true,
    batch_size: event.batch_size ?? 1, batch_index: event.batch_index ?? 0,
    amount: event.amount, banker_cards: event.banker_cards,
    ...(((event.batch_size > 1 && row.status === 'settled') ||
      (event.single_opponent === true && (event.user_id === req.user.id || row.banker_user_id === req.user.id)))
      ? { player_cards: event.player_cards ?? [] } : {}),
  })));
  const turn = await one(db, `SELECT id, banker_user_id, banker_is_bot, banker_taken_over, initial_bankroll, remaining_bankroll,
    hands_played, topped_up FROM shan_banker_turns WHERE room_id = ? AND status = 'active'`, [roomId]);
  if (!turn) return res.json({ ...purse, turn: null, hand: null, next_banker: await nextBanker(db, roomId), last_result: lastResult, catch_events: catchEvents });
  const hand = await one(db, `SELECT id, hand_number, status, private_state FROM shan_hands WHERE turn_id = ? ORDER BY hand_number DESC LIMIT 1`, [turn.id]);
  // What the banker has left to pay with, bot or player alike: the table is entitled to know what
  // it is playing against, and the turn ends when this can no longer cover the minimum bet.
  const publicTurn = { id: turn.id, banker_user_id: turn.banker_user_id, banker_is_bot: Boolean(turn.banker_is_bot || turn.banker_taken_over), hands_played: turn.hands_played,
    remaining_bankroll: turn.remaining_bankroll, topped_up: Number(turn.topped_up ?? 0),
    minimum_bet: minimumBet(turn.initial_bankroll, await turnMinimumBetPercent(db, turn.id)), ...await shanTurnFees(db, turn.id) };
  // Whether this reader may put more on the bankroll: the player banking it, in a room where the
  // banker names their own stake. Between hands as well, which the table works out from the hand
  // itself (services/shan-banker.js, POST /turns/:id/bankroll).
  publicTurn.can_top_up = !publicTurn.banker_is_bot && turn.banker_user_id === req.user.id
    && await roomBankerBankroll(db, roomId) === null;
  if (publicTurn.banker_is_bot) {
    const setting = await one(db, `SELECT value FROM settings WHERE key = 'shan_bot_settings'`);
    const botSettings = setting ? JSON.parse(setting.value) : null;
    if (botSettings?.mode === 'target') publicTurn.player_win_target = botSettings.player_win_target;
  }
  // The starting bankroll is shown only during the first hand's betting phase.
  if (!hand || (hand.hand_number === 1 && hand.status === 'betting')) publicTurn.initial_bankroll = turn.initial_bankroll;
  if (!hand) return res.json({ ...purse, turn: publicTurn, hand: null, last_result: lastResult, catch_events: catchEvents });
  const bets = await all(db, `SELECT user_id, stake, status FROM shan_bets WHERE hand_id = ? ORDER BY id`, [hand.id]);
  const myBet = resultOf(await one(db, `SELECT stake, status, outcome, multiplier, payout, fee, settled_banker_cards, settled_player_cards
    FROM shan_bets WHERE hand_id = ? AND user_id = ?`, [hand.id, req.user.id]));
  const state = JSON.parse(hand.private_state);
  const botSettings = await all(db, `SELECT value FROM settings WHERE key IN ('shan_local_bot_player_id', 'shan_local_funded_bot_player_id')`);
  const botPlayerIds = new Set(botSettings.map((row) => Number(row.value)));
  const caughtIds = new Set((state.pendingCatches ?? []).map((entry) => entry.userId));
  const players = (state.players ?? []).map((player) => ({ user_id: player.userId, is_bot: botPlayerIds.has(player.userId), card_count: player.cards.length, stood: Boolean(player.stood), caught: caughtIds.has(player.userId) }));
  for (const bet of bets) bet.is_bot = botPlayerIds.has(bet.user_id);
  const own = (state.players ?? []).find((player) => player.userId === req.user.id);
  const isBanker = !turn.banker_taken_over && turn.banker_user_id === req.user.id;
  const myTurn = !Object.hasOwn(state, 'actionTurnUserId') || state.actionTurnUserId === req.user.id;
  // A banker showing ဒို ends the hand: nobody draws against it, so no move is offered and the table
  // says why instead (services/shan-actions.js).
  const bankerDo = bankerDoEndsHand(state.banker);
  const actions = hand.status === 'playing' && !bankerDo && own && !own.stood && myBet?.status === 'held' && myTurn ? playerActions(own.cards) : [];
  const localClock = process.env.SHAN_LOCAL_GAME === '1' && process.env.NODE_ENV !== 'production' && config.dbUrl.startsWith('file:');
  const autoDealAt = localClock ? await localBotBettingDeadline(db, hand.id)
    : await onlineShanEnabled(db) ? await localBotBettingDeadline(db, hand.id, undefined, null) : null;
  res.json({
    ...purse,
    turn: publicTurn, last_result: lastResult, catch_events: catchEvents,
    hand: { id: hand.id, number: hand.hand_number, status: hand.status, players, bets, my_bet: myBet ?? null,
      wait_for_next_hand: member.wait_for_hand_id === hand.id,
      auto_deal_at: autoDealAt,
      action_turn_user_id: state.actionTurnUserId ?? null,
      action_deadline_ms: state.actionDeadlineMs ?? null,
      server_now_ms: Date.now(),
      available_actions: actions,
      banker_can_draw: Boolean(isBanker && hand.status === 'playing' && !state.bankerStood && canBankerDraw(state.banker)),
      own_do: isDealtDo(isBanker ? state.banker : own?.cards),
      // The banker is showing ဒို, so the hand is over: nobody draws, and every player who is not
      // ဒို has lost. The table says so in place of the draw / stand buttons.
      banker_do: bankerDo,
      single_catch_complete: Boolean((state.catchEvents ?? []).some((event) => event.single_opponent === true)),
      multi_catch_complete: hand.status === 'settled' && (state.catchEvents ?? []).some((event) => event.batch_size > 1),
      own_cards: isBanker ? (state.banker ?? []) : (own?.cards ?? []),
    },
  });
});
