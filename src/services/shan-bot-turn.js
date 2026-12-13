import { all, one } from '../db.js';
import { badRequest, notFound } from '../errors.js';
import { botDecision } from './shan-bot.js';
import { bankerDraw, catchPlayer, finishHand } from './shan-deal.js';
import { bankerDoEndsHand, singlePlayerHasDo } from './shan-actions.js';
import { points } from './shan-cards.js';

async function botPolicy(tx) {
  const row = await one(tx, `SELECT value FROM settings WHERE key = 'shan_bot_settings'`);
  const stored = row ? JSON.parse(row.value) : { mode: 'auto', stand_at: 5, catch_enabled: true };
  if (stored.mode === 'target') return { playerWinTarget: stored.player_win_target, catchEnabled: stored.catch_enabled };
  return stored.mode === 'manual'
    ? { standAt: stored.stand_at, drawPoints: stored.draw_points, catchEnabled: stored.catch_enabled }
    : { standAt: 5, catchEnabled: true };
}

// Internal only. The caller owns the write transaction and decides when the
// bot may act. This function never passes opponents' card faces to the policy.
export async function runBotStep(tx, handId) {
  const hand = await one(tx, `SELECT h.private_state, t.banker_taken_over FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id
    WHERE h.id = ? AND h.status = 'playing' AND t.status = 'active' AND (t.banker_is_bot = 1 OR t.banker_taken_over = 1)`, [handId]);
  if (!hand) throw notFound('Active bot hand not found');
  const state = JSON.parse(hand.private_state);
  if (state.bankerStood) throw badRequest('Banker has already stood');
  const held = await all(tx, `SELECT user_id FROM shan_bets WHERE hand_id = ? AND status = 'held'`, [handId]);
  const heldIds = new Set(held.map((row) => row.user_id));
  const caughtIds = new Set((state.pendingCatches ?? []).map((entry) => entry.userId));
  const opponents = state.players.filter((player) => heldIds.has(player.userId) && !caughtIds.has(player.userId)).map((player) => ({
    id: player.userId, cardCount: player.cards.length, catchable: player.cards.length === 3,
  }));
  const decision = botDecision(state.banker, opponents, await botPolicy(tx));
  if (decision.action === 'catch') return { action: 'catch', targetId: decision.targetId, result: await catchPlayer(tx, { handId, userId: decision.targetId }) };
  if (decision.action === 'draw') {
    await bankerDraw(tx, handId);
    return { action: 'draw' };
  }
  state.bankerStood = true;
  await tx.execute({ sql: 'UPDATE shan_hands SET private_state = ? WHERE id = ?', args: [JSON.stringify(state), handId] });
  return { action: 'stand' };
}

// Record eligible catches, then wait for the other players before finishing.
export async function advanceBotIfReady(tx, handId, now = Date.now()) {
  const hand = await one(tx, `SELECT h.private_state, t.banker_taken_over FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id
    WHERE h.id = ? AND h.status = 'playing' AND t.status = 'active' AND (t.banker_is_bot = 1 OR t.banker_taken_over = 1)`, [handId]);
  if (!hand) return { advanced: false };
  const state = JSON.parse(hand.private_state);
  if (Number.isSafeInteger(state.botCatchNotBeforeMs)) {
    if (now < state.botCatchNotBeforeMs) return { advanced: false };
    delete state.botCatchNotBeforeMs;
    await tx.execute({ sql: 'UPDATE shan_hands SET private_state = ? WHERE id = ?', args: [JSON.stringify(state), handId] });
  }
  if (singlePlayerHasDo(state)) {
    if (state.banker.length === 2 && !bankerDoEndsHand(state.banker) && points(state.banker) < 4) {
      await bankerDraw(tx, handId);
    }
    await finishHand(tx, handId);
    return { advanced: true };
  }
  let held = await all(tx, `SELECT user_id FROM shan_bets WHERE hand_id = ? AND status = 'held' ORDER BY id`, [handId]);
  const players = new Map(state.players.map((player) => [player.userId, player]));
  if (hand.banker_taken_over) {
    if (!bankerDoEndsHand(state.banker) && held.some((row) => !players.get(row.user_id)?.stood)) return { advanced: false };
    // Public table: banker on 0–3 must take a third card before settlement.
    if (state.banker.length === 2 && !bankerDoEndsHand(state.banker) && points(state.banker) < 4) {
      await bankerDraw(tx, handId);
    }
    await finishHand(tx, handId);
    return { advanced: true };
  }
  if (!state.bankerStood && !bankerDoEndsHand(state.banker)) {
    const policy = await botPolicy(tx);
    for (let step = 0; step < state.players.length; step++) {
      const current = JSON.parse((await one(tx, 'SELECT private_state FROM shan_hands WHERE id = ?', [handId])).private_state);
      const caughtIds = new Set((current.pendingCatches ?? []).map((entry) => entry.userId));
      const opponents = held.map((row) => players.get(row.user_id)).filter((player) => player && !caughtIds.has(player.userId)).map((player) => ({
        id: player.userId, cardCount: player.cards.length, catchable: player.cards.length === 3,
      }));
      if (botDecision(state.banker, opponents, policy).action !== 'catch') break;
      await runBotStep(tx, handId);
      held = await all(tx, `SELECT user_id FROM shan_bets WHERE hand_id = ? AND status = 'held' ORDER BY id`, [handId]);
    }
  }
  if (!bankerDoEndsHand(state.banker) && held.some((row) => !players.get(row.user_id)?.stood)) return { advanced: false };
  if (!state.bankerStood) {
    // At most one draw, one catch per player, and one stand are possible.
    for (let step = 0; step < state.players.length + 3; step++) {
      const result = await runBotStep(tx, handId);
      if (result.action === 'stand') break;
    }
  }
  const finalState = JSON.parse((await one(tx, 'SELECT private_state FROM shan_hands WHERE id = ?', [handId])).private_state);
  if (!finalState.bankerStood) throw badRequest('Bot could not finish its turn');
  await finishHand(tx, handId);
  return { advanced: true };
}
