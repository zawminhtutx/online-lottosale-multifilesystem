import { Router } from 'express';
import { z } from 'zod';
import { db, one, withTransaction } from '../db.js';
import { requireRole } from '../auth.js';
import { badRequest, forbidden, notFound } from '../errors.js';
import { startHumanBanker, finishHumanBanker, topUpBankerBankroll } from '../services/shan-banker.js';
import { openNextHand } from '../services/shan-hands.js';
import { holdBet } from '../services/shan-bets.js';
import { bankerDraw, catchPlayer, dealHand, finishHand, playerDraw, playerStand } from '../services/shan-deal.js';
import { advanceBotIfReady } from '../services/shan-bot-turn.js';
import { currentShanFees } from '../services/shan-fees.js';
import { onlineShanEnabled, startOnlinePublicBotIfNeeded } from '../services/shan-online-public.js';
import { addLocalPublicBotBet, playLocalPublicBot } from '../services/shan-local-bot-player.js';
import { config } from '../config.js';
import { shanPointsGameReady } from '../services/game-points.js';

export const router = Router();
router.use(requireRole('user', 'agent', 'master'));
async function gameEnabled(_req, _res, next) {
  const local = process.env.SHAN_LOCAL_GAME === '1' && process.env.NODE_ENV !== 'production' && config.dbUrl.startsWith('file:');
  if ((local && await shanPointsGameReady(db)) || await onlineShanEnabled(db)) return next();
  next(notFound());
}
const id = z.coerce.number().int().positive();

async function requireBanker(tx, handId, userId) {
  const row = await one(tx, `SELECT t.banker_user_id FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id
    WHERE h.id = ? AND t.status = 'active' AND t.banker_is_bot = 0 AND t.banker_taken_over = 0`, [handId]);
  if (!row) throw notFound('Hand not found');
  if (row.banker_user_id !== userId) throw forbidden();
}

router.post('/rooms/:roomId/banker', gameEnabled, async (req, res) => {
  const roomId = id.parse(req.params.roomId);
  const { bankroll, expected_fees: expectedFees } = z.object({ bankroll: z.number().int().min(50), accept_rules: z.literal(true),
    expected_fees: z.object({ player_win_fee_percent: z.number().int().min(0).max(100), banker_profit_fee_percent: z.number().int().min(0).max(100) }).optional() }).parse(req.body);
  const turn = await withTransaction(async (tx) => {
    const fees = await currentShanFees(tx);
    if (expectedFees && (expectedFees.player_win_fee_percent !== fees.player_win_fee_percent || expectedFees.banker_profit_fee_percent !== fees.banker_profit_fee_percent)) throw badRequest('Fee settings changed; review the rules again');
    const created = await startHumanBanker(tx, { roomId, userId: req.user.id, bankroll });
    await tx.execute({ sql: `UPDATE shan_banker_turns SET rules_accepted_at = datetime('now') WHERE id = ?`, args: [created.id] });
    if (await onlineShanEnabled(tx)) {
      const hand = await openNextHand(tx, created.id);
      await addLocalPublicBotBet(tx, hand.id, null);
    }
    return created;
  });
  res.status(201).json(turn);
});

router.post('/turns/:turnId/hands', gameEnabled, async (req, res) => {
  const turnId = id.parse(req.params.turnId);
  const result = await withTransaction(async (tx) => {
    const turn = await one(tx, `SELECT banker_user_id, room_id FROM shan_banker_turns WHERE id = ? AND status = 'active' AND banker_is_bot = 0 AND banker_taken_over = 0`, [turnId]);
    if (!turn) throw notFound('Turn not found');
    if (turn.banker_user_id !== req.user.id) throw forbidden();
    const hand = await openNextHand(tx, turnId);
    if (await onlineShanEnabled(tx)) await addLocalPublicBotBet(tx, hand.id, null);
    return hand;
  });
  res.status(201).json(result);
});

router.post('/hands/:handId/bets', gameEnabled, async (req, res) => {
  const handId = id.parse(req.params.handId);
  const { stake, request_id: requestId } = z.object({ stake: z.number().int().positive(), request_id: z.string() }).parse(req.body);
  res.json(await withTransaction(async (tx) => {
    const bet = await holdBet(tx, { handId, userId: req.user.id, stake, requestId });
    const hand = await one(tx, 'SELECT t.room_id FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id WHERE h.id = ?', [handId]);
    if (!bet.replay && hand && await onlineShanEnabled(tx)) {
      await startOnlinePublicBotIfNeeded(tx, hand.room_id);
    }
    return bet;
  }));
});

router.post('/hands/:handId/:action', gameEnabled, async (req, res) => {
  const handId = id.parse(req.params.handId);
  const action = z.enum(['deal', 'draw', 'stand', 'banker-draw', 'catch', 'finish']).parse(req.params.action);
  const result = await withTransaction(async (tx) => {
    if (action === 'draw' || action === 'stand') {
      const player = action === 'draw'
        ? await playerDraw(tx, { handId, userId: req.user.id })
        : await playerStand(tx, { handId, userId: req.user.id });
      await advanceBotIfReady(tx, handId);
      const hand = await one(tx, 'SELECT t.room_id FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id WHERE h.id = ?', [handId]);
      if (hand && await onlineShanEnabled(tx)) await startOnlinePublicBotIfNeeded(tx, hand.room_id);
      return player;
    }
    await requireBanker(tx, handId, req.user.id);
    const hand = await one(tx, 'SELECT t.room_id FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id WHERE h.id = ?', [handId]);
    const onlineGame = hand && await onlineShanEnabled(tx);
    if (action === 'deal') {
      const dealt = await dealHand(tx, handId);
      if (onlineGame) await playLocalPublicBot(tx, handId, null);
      return dealt;
    }
    if (action === 'banker-draw') return bankerDraw(tx, handId);
    if (action === 'catch') {
      const { user_id: userId } = z.object({ user_id: z.number().int().positive() }).parse(req.body);
      return catchPlayer(tx, { handId, userId });
    }
    const result = await finishHand(tx, handId);
    if (onlineGame) await startOnlinePublicBotIfNeeded(tx, hand.room_id);
    return result;
  });
  res.json(result);
});

// မတည်ငွေ ထပ်ထည့်မည်: more onto the bankroll between hands, where the room lets the banker name
// their own stake. The bettors' minimum bet is untouched (services/shan-banker.js).
router.post('/turns/:turnId/bankroll', gameEnabled, async (req, res) => {
  const turnId = id.parse(req.params.turnId);
  const { points } = z.object({ points: z.number().int().min(50) }).parse(req.body);
  res.json(await withTransaction((tx) => topUpBankerBankroll(tx, { turnId, userId: req.user.id, points })));
});

router.post('/turns/:turnId/finish', gameEnabled, async (req, res) => {
  const turnId = id.parse(req.params.turnId);
  const result = await withTransaction(async (tx) => {
    const turn = await one(tx, `SELECT banker_user_id FROM shan_banker_turns WHERE id = ? AND status = 'active' AND banker_is_bot = 0 AND banker_taken_over = 0`, [turnId]);
    if (!turn) throw notFound('Turn not found');
    if (turn.banker_user_id !== req.user.id) throw forbidden();
    return finishHumanBanker(tx, turnId);
  });
  res.json(result);
});
