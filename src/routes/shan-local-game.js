import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { requireRole } from '../auth.js';
import { db, one, withTransaction } from '../db.js';
import { badRequest, forbidden, notFound } from '../errors.js';
import { startHumanBanker, finishHumanBanker, startLocalBotBanker, finishTestBotBanker, topUpBankerBankroll } from '../services/shan-banker.js';
import { openNextHand } from '../services/shan-hands.js';
import { holdBet } from '../services/shan-bets.js';
import { bankerDraw, catchPlayer, dealHand, finishHand, playerDraw, playerStand } from '../services/shan-deal.js';
import { advanceBotIfReady } from '../services/shan-bot-turn.js';
import { startNextLocalBot } from '../services/shan-local-rotation.js';
import { addLocalPublicBotBet, playLocalPublicBot } from '../services/shan-local-bot-player.js';
import { currentShanFees } from '../services/shan-fees.js';
import { localBotBettingDeadline } from '../services/shan-local-clock.js';
import { shanPointsGameReady } from '../services/game-points.js';
import { requireRoomSeat } from '../services/shan-room.js';

export const router = Router();
router.use(async (req, res, next) => {
  if (process.env.SHAN_LOCAL_GAME !== '1' || process.env.NODE_ENV === 'production' || !config.dbUrl.startsWith('file:')) return next(notFound());
  if (!await shanPointsGameReady(db)) return next(notFound('Game point wallet is unavailable'));
  next();
});
router.use(requireRole('user', 'agent', 'master'));
const id = z.coerce.number().int().positive();
async function banker(tx, handId, userId) {
  const row = await one(tx, `SELECT t.banker_user_id FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id
    WHERE h.id = ? AND t.status = 'active' AND t.banker_is_bot = 0 AND t.banker_taken_over = 0`, [handId]);
  if (!row) throw notFound('Hand not found');
  if (row.banker_user_id !== userId) throw forbidden();
}
async function botOwner(tx, handId, userId) {
  const row = await one(tx, `SELECT r.owner_id FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id
    JOIN shan_rooms r ON r.id = t.room_id WHERE h.id = ? AND t.status = 'active' AND t.banker_is_bot = 1 AND r.status = 'open'`, [handId]);
  if (!row) throw notFound('Bot hand not found');
  if (row.owner_id !== userId) throw forbidden();
}
async function startBotAfterHand(tx, handId) {
  const row = await one(tx, `SELECT t.room_id FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id WHERE h.id = ?`, [handId]);
  if (row) await startNextLocalBot(tx, row.room_id);
}

async function advanceSoloPublicHand(tx, handId, deal = false) {
  const row = await one(tx, `SELECT h.status, h.turn_id, t.room_id, t.banker_is_bot,
      (SELECT COUNT(*) FROM shan_room_members m WHERE m.room_id = t.room_id) AS member_count
    FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id
    JOIN settings s ON s.key = 'shan_local_public_room' AND s.value = CAST(t.room_id AS TEXT)
    WHERE h.id = ? AND t.status = 'active'`, [handId]);
  if (!row || !row.banker_is_bot || Number(row.member_count) !== 1) return;
  if (deal && row.status === 'betting') {
    await dealHand(tx, handId);
    await advanceBotIfReady(tx, handId);
  }
  const hand = await one(tx, `SELECT h.status, t.status AS turn_status FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id WHERE h.id = ?`, [handId]);
  if (hand?.status === 'settled' && hand.turn_status === 'active') await openNextHand(tx, row.turn_id);
}

// The public room is created lazily in the disposable local database and its
// identity remains stable even when the last member leaves.
router.post('/public-room/join', async (req, res) => {
  const result = await withTransaction(async (tx) => {
    const setting = await one(tx, `SELECT value FROM settings WHERE key = 'shan_local_public_room'`);
    let room = setting && await one(tx, `SELECT id, owner_id FROM shan_rooms WHERE id = ? AND status = 'open'`, [Number(setting.value)]);
    if (!room) {
      room = await one(tx, `INSERT INTO shan_rooms(owner_id) VALUES (?) RETURNING id, owner_id`, [req.user.id]);
      await tx.execute({ sql: `INSERT INTO settings(key, value, updated_at) VALUES ('shan_local_public_room', ?, datetime('now'))
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, args: [String(room.id)] });
    }
    const count = await one(tx, 'SELECT COUNT(*) AS n FROM shan_room_members WHERE room_id = ?', [room.id]);
    if (Number(count.n) === 0) await tx.execute({ sql: 'UPDATE shan_rooms SET owner_id = ? WHERE id = ?', args: [req.user.id, room.id] });
    const current = await one(tx, `SELECT h.id FROM shan_hands h JOIN shan_banker_turns t ON t.id = h.turn_id
      WHERE t.room_id = ? AND t.status = 'active' AND (h.status = 'playing' OR
        (h.status = 'betting' AND EXISTS (SELECT 1 FROM shan_bets b WHERE b.hand_id = h.id AND b.status = 'held')))
      ORDER BY h.id DESC LIMIT 1`, [room.id]);
    await requireRoomSeat(tx, room.id, req.user.id);
    await tx.execute({ sql: 'INSERT OR IGNORE INTO shan_room_members(room_id, user_id, wait_for_hand_id) VALUES (?, ?, ?)', args: [room.id, req.user.id, current?.id ?? null] });
    const active = await one(tx, `SELECT id, banker_is_bot FROM shan_banker_turns WHERE room_id = ? AND status = 'active'`, [room.id]);
    if (!active && !(await one(tx, `SELECT id FROM shan_banker_turns WHERE room_id = ? LIMIT 1`, [room.id]))) {
      const turn = await startLocalBotBanker(tx, { roomId: room.id, userId: req.user.id });
      await openNextHand(tx, turn.id);
    } else if (!active) {
      await startNextLocalBot(tx, room.id);
    } else if (active?.banker_is_bot) {
      const last = await one(tx, 'SELECT id FROM shan_hands WHERE turn_id = ? ORDER BY id DESC LIMIT 1', [active.id]);
      if (last) await advanceSoloPublicHand(tx, last.id);
    }
    const seat = await one(tx, 'SELECT wait_for_hand_id FROM shan_room_members WHERE room_id = ? AND user_id = ?', [room.id, req.user.id]);
    return { id: room.id, wait_for_next_hand: Boolean(seat?.wait_for_hand_id), wait_for_hand_id: seat?.wait_for_hand_id ?? null };
  });
  res.json(result);
});

router.post('/rooms/:roomId/bot', async (req, res) => {
  const roomId = id.parse(req.params.roomId);
  const result = await withTransaction(async (tx) => {
    const turn = await startLocalBotBanker(tx, { roomId, userId: req.user.id });
    const hand = await openNextHand(tx, turn.id);
    return { turn, hand };
  });
  res.status(201).json(result);
});

router.post('/hands/:handId/bot/:action', async (req, res) => {
  const handId = id.parse(req.params.handId);
  z.literal('deal').parse(req.params.action);
  const result = await withTransaction(async (tx) => {
    await botOwner(tx, handId, req.user.id);
    const deadline = await localBotBettingDeadline(tx, handId);
    if (deadline !== null && Date.now() < deadline) throw badRequest('Betting is open for 30 seconds after the first bet');
    const result = await dealHand(tx, handId);
    await advanceBotIfReady(tx, handId);
    await startBotAfterHand(tx, handId);
    return result;
  });
  res.json(result);
});

router.post('/turns/:turnId/bot/:action', async (req, res) => {
  const turnId = id.parse(req.params.turnId);
  const action = z.enum(['next', 'finish']).parse(req.params.action);
  const result = await withTransaction(async (tx) => {
    const row = await one(tx, `SELECT r.owner_id FROM shan_banker_turns t JOIN shan_rooms r ON r.id = t.room_id
      WHERE t.id = ? AND t.banker_is_bot = 1 AND t.status = 'active' AND r.status = 'open'`, [turnId]);
    if (!row) throw notFound('Bot turn not found');
    if (row.owner_id !== req.user.id) throw forbidden();
    return action === 'next' ? openNextHand(tx, turnId) : finishTestBotBanker(tx, turnId);
  });
  res.json(result);
});

router.post('/rooms/:roomId/banker', async (req, res) => {
  const roomId = id.parse(req.params.roomId);
  const { bankroll, expected_fees: expectedFees } = z.object({ bankroll: z.number().int().min(50), accept_rules: z.literal(true),
    expected_fees: z.object({ player_win_fee_percent: z.number().int().min(0).max(100), banker_profit_fee_percent: z.number().int().min(0).max(100) }).optional() }).parse(req.body);
  const turn = await withTransaction(async (tx) => {
    const fees = await currentShanFees(tx);
    if (expectedFees && (expectedFees.player_win_fee_percent !== fees.player_win_fee_percent || expectedFees.banker_profit_fee_percent !== fees.banker_profit_fee_percent)) throw badRequest('Fee settings changed; review the rules again');
    const created = await startHumanBanker(tx, { roomId, userId: req.user.id, bankroll });
    await tx.execute({ sql: `UPDATE shan_banker_turns SET rules_accepted_at = datetime('now') WHERE id = ?`, args: [created.id] });
    if (await one(tx, `SELECT key FROM settings WHERE key = 'shan_local_public_room' AND value = ?`, [String(roomId)])) {
      const hand = await openNextHand(tx, created.id);
      await addLocalPublicBotBet(tx, hand.id);
    }
    return created;
  });
  res.status(201).json(turn);
});

router.post('/turns/:turnId/hands', async (req, res) => {
  const turnId = id.parse(req.params.turnId);
  const result = await withTransaction(async (tx) => {
    const turn = await one(tx, `SELECT banker_user_id FROM shan_banker_turns WHERE id = ? AND status = 'active' AND banker_is_bot = 0 AND banker_taken_over = 0`, [turnId]);
    if (!turn) throw notFound('Turn not found');
    if (turn.banker_user_id !== req.user.id) throw forbidden();
    const hand = await openNextHand(tx, turnId);
    await addLocalPublicBotBet(tx, hand.id);
    return hand;
  });
  res.status(201).json(result);
});

router.post('/hands/:handId/bets', async (req, res) => {
  const handId = id.parse(req.params.handId);
  const { stake, request_id: requestId } = z.object({ stake: z.number().int().positive(), request_id: z.string() }).parse(req.body);
  res.json(await withTransaction(async (tx) => {
    const bet = await holdBet(tx, { handId, userId: req.user.id, stake, requestId });
    if (!bet.replay) await advanceSoloPublicHand(tx, handId, true);
    return bet;
  }));
});

router.post('/hands/:handId/:action', async (req, res) => {
  const handId = id.parse(req.params.handId);
  const action = z.enum(['deal', 'draw', 'stand', 'banker-draw', 'catch', 'finish']).parse(req.params.action);
  const result = await withTransaction(async (tx) => {
    if (action === 'draw' || action === 'stand') {
      const player = action === 'draw' ? await playerDraw(tx, { handId, userId: req.user.id }) : await playerStand(tx, { handId, userId: req.user.id });
      await advanceBotIfReady(tx, handId);
      await startBotAfterHand(tx, handId);
      await advanceSoloPublicHand(tx, handId);
      return player;
    }
    await banker(tx, handId, req.user.id);
    if (action === 'deal') {
      const dealt = await dealHand(tx, handId);
      await playLocalPublicBot(tx, handId);
      return dealt;
    }
    if (action === 'banker-draw') return bankerDraw(tx, handId);
    if (action === 'catch') {
      const { user_id: userId } = z.object({ user_id: z.number().int().positive() }).parse(req.body);
      return catchPlayer(tx, { handId, userId });
    }
    const result = await finishHand(tx, handId);
    await startBotAfterHand(tx, handId);
    return result;
  });
  res.json(result);
});

// မတည်ငွေ ထပ်ထည့်မည်: more onto the bankroll between hands, where the room lets the banker name
// their own stake. The bettors' minimum bet is untouched (services/shan-banker.js).
router.post('/turns/:turnId/bankroll', async (req, res) => {
  const turnId = id.parse(req.params.turnId);
  const { points } = z.object({ points: z.number().int().min(50) }).parse(req.body);
  res.json(await withTransaction((tx) => topUpBankerBankroll(tx, { turnId, userId: req.user.id, points })));
});

router.post('/turns/:turnId/finish', async (req, res) => {
  const turnId = id.parse(req.params.turnId);
  const result = await withTransaction(async (tx) => {
    const turn = await one(tx, `SELECT banker_user_id FROM shan_banker_turns WHERE id = ? AND status = 'active' AND banker_is_bot = 0 AND banker_taken_over = 0`, [turnId]);
    if (!turn) throw notFound('Turn not found');
    if (turn.banker_user_id !== req.user.id) throw forbidden();
    return finishHumanBanker(tx, turnId);
  });
  res.json(result);
});
