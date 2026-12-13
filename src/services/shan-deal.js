import { all, one } from '../db.js';
import { badRequest, notFound } from '../errors.js';
import { compareHands, handMultiplier, points, shuffledDeck } from './shan-cards.js';
import { bankerDoEndsHand, canBankerDraw, canCatchAtThree, playerActions, singlePlayerHasDo, standsAsDealt } from './shan-actions.js';
import { settleHeldBet } from './shan-payouts.js';
import { finishDisconnectedBanker, finishHumanBanker, finishTestBotBanker } from './shan-banker.js';
import { bankerTurnIsOver } from './shan-settlement.js';
import { advancePlayerTurn, requirePlayerTurn } from './shan-player-turn.js';
import { playerTurnSeconds } from './shan-bet-policy.js';
import { shanTurnRates } from './shan-rates.js';

// Private state must never be returned to clients; each client may only receive
// their own cards. Call both functions inside a write transaction.
export async function dealHand(tx, handId) {
  const hand = await one(tx, `SELECT h.id, h.status, t.status AS turn_status FROM shan_hands h
    JOIN shan_banker_turns t ON t.id = h.turn_id WHERE h.id = ?`, [handId]);
  if (!hand) throw notFound('Hand not found');
  if (hand.status !== 'betting' || hand.turn_status !== 'active') throw badRequest('Hand cannot be dealt');
  const bets = await all(tx, `SELECT user_id FROM shan_bets WHERE hand_id = ? AND status = 'held' ORDER BY id`, [handId]);
  if (!bets.length) throw badRequest('No players have bet');
  if ((bets.length + 1) * 3 > 52) throw badRequest('Too many players');
  const deck = shuffledDeck();
  // The hand keeps the move window it was dealt with, so the admin's setting applies from the next
  // hand on rather than cutting a move short (shan-player-turn.js).
  const state = { deck, banker: [], turnMs: (await playerTurnSeconds(tx)) * 1000,
    players: bets.map(({ user_id }) => ({ userId: user_id, cards: [], stood: false })) };
  for (let round = 0; round < 2; round++) {
    for (const player of state.players) player.cards.push(deck.pop());
    state.banker.push(deck.pop());
  }
  // A banker dealt ဒို ends the hand where it stands: nobody draws against it, so every hand stands
  // as dealt and the move is the banker's (shan-actions.js).
  for (const player of state.players) player.stood = standsAsDealt(state.banker, player.cards);
  advancePlayerTurn(state);
  await tx.execute({ sql: `UPDATE shan_hands SET status = 'playing', private_state = ? WHERE id = ?`, args: [JSON.stringify(state), handId] });
  return { handId, playerCount: state.players.length };
}

export async function playerStand(tx, { handId, userId, automatic = false }) {
  const hand = await one(tx, `SELECT private_state FROM shan_hands WHERE id = ? AND status = 'playing'`, [handId]);
  if (!hand) throw notFound('Active hand not found');
  const bet = await one(tx, `SELECT id FROM shan_bets WHERE hand_id = ? AND user_id = ? AND status = 'held'`, [handId, userId]);
  const state = JSON.parse(hand.private_state);
  const player = state.players.find((entry) => entry.userId === userId);
  if (!bet || !player) throw notFound('Player not found');
  requirePlayerTurn(state, userId, Date.now(), automatic);
  if (state.pendingCatches?.some((entry) => entry.userId === userId)) throw badRequest('Player has already been caught');
  if (!playerActions(player.cards).includes('stand')) throw badRequest('Must draw');
  player.stood = true;
  if (Object.hasOwn(state, 'actionTurnUserId')) advancePlayerTurn(state);
  await tx.execute({ sql: 'UPDATE shan_hands SET private_state = ? WHERE id = ?', args: [JSON.stringify(state), handId] });
  return { cards: player.cards, stood: true };
}

// A seat that cannot act any more: its bet was refunded, or a catch settled it. Nothing is owed to
// it, so it is closed and the turn moves on — otherwise the hand would wait for a player who is no
// longer in it. Internal only; the clock calls this when a seat's bet has gone.
export async function retirePlayerSeat(tx, { handId, userId }) {
  const hand = await one(tx, `SELECT private_state FROM shan_hands WHERE id = ? AND status = 'playing'`, [handId]);
  if (!hand) return { retired: false };
  const state = JSON.parse(hand.private_state);
  const player = state.players.find((entry) => entry.userId === userId);
  if (!player || player.stood) return { retired: false };
  player.stood = true;
  if (Object.hasOwn(state, 'actionTurnUserId')) advancePlayerTurn(state);
  await tx.execute({ sql: 'UPDATE shan_hands SET private_state = ? WHERE id = ?', args: [JSON.stringify(state), handId] });
  return { retired: true };
}

// Only trusted server code may call this; the request layer must authorize the
// current banker before entering the transaction.
export async function catchPlayer(tx, { handId, userId }) {
  const hand = await one(tx, `SELECT private_state, turn_id FROM shan_hands WHERE id = ? AND status = 'playing'`, [handId]);
  if (!hand) throw notFound('Active hand not found');
  const bet = await one(tx, `SELECT id, stake FROM shan_bets WHERE hand_id = ? AND user_id = ? AND status = 'held'`, [handId, userId]);
  const state = JSON.parse(hand.private_state);
  const player = state.players.find((entry) => entry.userId === userId);
  if (!bet || !player) throw notFound('Player not found');
  if (state.pendingCatches?.some((entry) => entry.userId === userId)) throw badRequest('Player has already been caught');
  if (!canCatchAtThree(state.banker, player.cards)) throw badRequest('Cannot catch this player');
  const comparison = compareHands(player.cards, state.banker);
  if (comparison === 0) throw badRequest('Hands cannot be ranked');
  const outcome = comparison > 0 ? 'win' : 'loss';
  const rates = await shanTurnRates(tx, hand.turn_id);
  const multiplier = handMultiplier(comparison > 0 ? player.cards : state.banker, rates);
  if (state.players.length > 1) {
    state.pendingCatches ??= [];
    state.pendingCatches.push({ userId, betId: bet.id, bankerCards: state.banker.map((card) => ({ ...card })),
      playerCards: player.cards.map((card) => ({ ...card })) });
    player.stood = true;
    if (state.actionTurnUserId === userId) advancePlayerTurn(state);
    await tx.execute({ sql: 'UPDATE shan_hands SET private_state = ? WHERE id = ?', args: [JSON.stringify(state), handId] });
    return { pending: true };
  }
  const settlement = await settleHeldBet(tx, { betId: bet.id, outcome, multiplier, bankerCards: state.banker, playerCards: player.cards });
  player.stood = true;
  if (state.actionTurnUserId === userId) advancePlayerTurn(state);
  state.catchEvents ??= [];
  state.catchEvents.push({ id: bet.id, hand_id: handId, user_id: userId, outcome, caught: true, single_opponent: true,
    amount: outcome === 'win' ? settlement.payout - settlement.fee : bet.stake * multiplier,
    banker_cards: state.banker, player_cards: player.cards });
  await tx.execute({ sql: 'UPDATE shan_hands SET private_state = ? WHERE id = ?', args: [JSON.stringify(state), handId] });
  return { outcome, multiplier, settlement };
}

// Authorization of the human banker (or bot scheduler) belongs to the caller.
export async function bankerDraw(tx, handId) {
  const hand = await one(tx, `SELECT private_state FROM shan_hands WHERE id = ? AND status = 'playing'`, [handId]);
  if (!hand) throw notFound('Active hand not found');
  const state = JSON.parse(hand.private_state);
  if (state.bankerStood || !canBankerDraw(state.banker) || !state.deck.length) throw badRequest('Banker cannot draw');
  state.banker.push(state.deck.pop());
  await tx.execute({ sql: 'UPDATE shan_hands SET private_state = ? WHERE id = ?', args: [JSON.stringify(state), handId] });
  return { cards: state.banker };
}

// Complete the remaining comparisons after all players finish their actions.
// All wallet, bankroll and hand changes share the caller's write transaction.
export async function finishHand(tx, handId) {
  const hand = await one(tx, `SELECT h.private_state, h.turn_id, t.hands_played FROM shan_hands h
    JOIN shan_banker_turns t ON t.id = h.turn_id WHERE h.id = ? AND h.status = 'playing' AND t.status = 'active'`, [handId]);
  if (!hand) throw notFound('Active hand not found');
  if (hand.hands_played >= 5) throw badRequest('Banker turn is complete');
  const state = JSON.parse(hand.private_state);
  // Public table: banker on 0–3 must take a third card before the hand can settle.
  if (state.banker.length === 2 && !bankerDoEndsHand(state.banker) && points(state.banker) < 4) throw badRequest('Banker must draw');
  const bets = await all(tx, `SELECT id, user_id, stake FROM shan_bets WHERE hand_id = ? AND status = 'held' ORDER BY id`, [handId]);
  const pending = bets.map((bet) => ({ bet, player: state.players.find((player) => player.userId === bet.user_id) }));
  // A banker showing ဒို needs nobody's move: whoever is not ဒို has lost already (shan-actions.js).
  if (pending.some(({ player }) => !player || (!player.stood && !bankerDoEndsHand(state.banker)))) throw badRequest('Players have not finished');
  const results = pending.map(({ bet, player }) => {
    const captured = (state.pendingCatches ?? []).find((entry) => entry.betId === bet.id && entry.userId === bet.user_id);
    const bankerCards = captured?.bankerCards ?? state.banker;
    const playerCards = captured?.playerCards ?? player.cards;
    const comparison = compareHands(playerCards, bankerCards);
    if (!comparison) throw badRequest('Hands cannot be ranked');
    return { bet, player, playerCards, bankerCards, captured: Boolean(captured), comparison };
  });
  const losers = results.filter((result) => result.comparison < 0);
  const winners = results.filter((result) => result.comparison > 0).sort((a, b) => compareHands(b.playerCards, a.playerCards));
  const settlements = [];
  const rates = await shanTurnRates(tx, hand.turn_id);
  for (const result of [...losers, ...winners]) {
    const outcome = result.comparison > 0 ? 'win' : 'loss';
    const multiplier = handMultiplier(outcome === 'win' ? result.playerCards : result.bankerCards, rates);
    const settlement = await settleHeldBet(tx, { betId: result.bet.id, outcome, multiplier, bankerCards: result.bankerCards, playerCards: result.playerCards });
    settlements.push({ userId: result.bet.user_id, outcome, multiplier, ...settlement });
    if (state.players.length >= 1) {
      state.catchEvents ??= [];
      state.catchEvents.push({ id: result.bet.id, hand_id: handId, user_id: result.bet.user_id, outcome, caught: result.captured,
        amount: outcome === 'win' ? settlement.payout - settlement.fee : result.bet.stake * multiplier,
        banker_cards: result.bankerCards, player_cards: result.playerCards,
        single_opponent: state.players.length === 1,
        batch_size: results.length, batch_index: settlements.length - 1 });
    }
  }
  await tx.execute({ sql: `UPDATE shan_hands SET status = 'settled', private_state = ?, settled_at = datetime('now') WHERE id = ?`, args: [JSON.stringify(state), handId] });
  await tx.execute({ sql: 'UPDATE shan_banker_turns SET hands_played = hands_played + 1 WHERE id = ?', args: [hand.turn_id] });
  const turn = await one(tx, 'SELECT banker_is_bot, banker_taken_over, hands_played, initial_bankroll, remaining_bankroll FROM shan_banker_turns WHERE id = ?', [hand.turn_id]);
  let turnFinished = false;
  if (turn.banker_taken_over || turn.hands_played >= 5 || bankerTurnIsOver(turn.remaining_bankroll)) {
    if (turn.banker_taken_over) await finishDisconnectedBanker(tx, hand.turn_id);
    else if (turn.banker_is_bot) await finishTestBotBanker(tx, hand.turn_id);
    else await finishHumanBanker(tx, hand.turn_id);
    turnFinished = true;
  }
  return { handId, settlements, turnFinished };
}

export async function playerDraw(tx, { handId, userId, automatic = false }) {
  const hand = await one(tx, `SELECT h.private_state, t.banker_is_bot FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id WHERE h.id = ? AND h.status = 'playing'`, [handId]);
  if (!hand) throw notFound('Active hand not found');
  const bet = await one(tx, `SELECT id FROM shan_bets WHERE hand_id = ? AND user_id = ? AND status = 'held'`, [handId, userId]);
  if (!bet) throw notFound('Player not found');
  const state = JSON.parse(hand.private_state);
  const player = state.players.find((entry) => entry.userId === userId);
  if (!player) throw notFound('Player not found');
  // The banker is showing ဒို, so the hand is over for everyone who is not ဒို themselves: no card
  // is given out against it, whosever turn it is and however the clock stands (shan-actions.js).
  if (bankerDoEndsHand(state.banker)) throw badRequest('ဒိုင် ဒိုဖဲ ဖြစ်သည် — ဖဲဆွဲစရာ မလိုပါ');
  requirePlayerTurn(state, userId, Date.now(), automatic);
  if (state.pendingCatches?.some((entry) => entry.userId === userId)) throw badRequest('Player has already been caught');
  if (player.stood || !playerActions(player.cards).includes('draw')) throw badRequest('Cannot draw');
  if (!state.deck.length) throw badRequest('Deck is empty');
  player.cards.push(state.deck.pop());
  player.stood = true;
  // The pause lets the player see the card before a bot banker catches at three. A draw taken for
  // an absent player shows nobody anything, so that hand settles without the wait.
  if (hand.banker_is_bot && !automatic) state.botCatchNotBeforeMs = Date.now() + 3000;
  if (Object.hasOwn(state, 'actionTurnUserId')) advancePlayerTurn(state);
  await tx.execute({ sql: 'UPDATE shan_hands SET private_state = ? WHERE id = ?', args: [JSON.stringify(state), handId] });
  return { cards: player.cards, stood: true };
}
