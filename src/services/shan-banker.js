import { one } from '../db.js';
import { badRequest, forbidden, notFound } from '../errors.js';
import { applyGamePoints } from './game-points.js';
import { bankerTurnIsOver, canCoverMinimumBet, closeBankerTurn } from './shan-settlement.js';
import { nextBanker } from './shan-rotation.js';
import { snapshotShanFees, shanTurnFees } from './shan-fees.js';
import { maxShanMultiplier, ratesForShanRoom, snapshotShanRates } from './shan-rates.js';
import { moveShanHouseFunds, creditShanHouseFee } from './shan-house-wallet.js';
import { currentMinimumBetPercent, snapshotMinimumBetPercent } from './shan-bet-policy.js';
import { roomBankerBankroll, roomBanksByBotOnly } from './shan-room.js';

// What the banker staked over the whole turn: the figure they sat down with plus every top-up
// (db/migrations/040). Older databases have no such column, and nothing in them was topped up.
const bankerPutIn = (turn) => turn.initial_bankroll + Number(turn.topped_up ?? 0);

// Local-test bot bankroll is virtual and must not be connected to real wallets.
// seatPassed: the player whose turn it was to bank let their time run out, so the house takes the
// chair for this one game. Only the clock passes it (shan-local-clock.js) — a player can never hand
// the bot a seat that belongs to somebody else.
export async function startTestBotBanker(tx, { roomId, userId, seatPassed = false }) {
  const room = await one(tx, `SELECT id FROM shan_rooms WHERE id = ? AND owner_id = ? AND status = 'open'`, [roomId, userId]);
  if (!room) throw notFound('Room not found');
  const count = await one(tx, 'SELECT COUNT(*) AS n FROM shan_room_members WHERE room_id = ?', [roomId]);
  // Three players or more is a table of its own — unless the room is the admin's Bot တစ်ဦးတည်း ဒိုင်
  // room, where the bot banks every game (db/migrations/041, services/shan-room.js).
  if (!seatPassed && Number(count.n) >= 3 && !await roomBanksByBotOnly(tx, roomId)) throw badRequest('Bot is unavailable with three or more players');
  if (await one(tx, `SELECT id FROM shan_banker_turns WHERE room_id = ? AND status = 'active'`, [roomId])) throw badRequest('Banker turn already active');
  const next = await nextBanker(tx, roomId);
  if (next && !next.is_bot && !seatPassed) throw badRequest('It is another banker\'s turn');
  const stored = await one(tx, `SELECT value FROM settings WHERE key = 'shan_bot_settings'`);
  // A normal room fixes what every banker puts up, the house bot included; anywhere else the bot
  // uses its own setting (services/shan-public-rooms.js).
  const bankroll = (await roomBankerBankroll(tx, roomId)) ?? (stored ? JSON.parse(stored.value).bankroll : 50);
  if (!Number.isSafeInteger(bankroll) || bankroll < 50 || bankroll > 1000000000) throw badRequest('Invalid bot bankroll setting');
  const botPolicySettings = stored ? JSON.parse(stored.value) : {};
  const maxMult = maxShanMultiplier(await ratesForShanRoom(tx, roomId));
  if (!canCoverMinimumBet(bankroll, bankroll, botPolicySettings.minimum_bet_percent ?? 10, maxMult)) {
    throw badRequest('Bankroll cannot cover the minimum bet');
  }
  const turn = await one(tx, `INSERT INTO shan_banker_turns(room_id, banker_is_bot, initial_bankroll, remaining_bankroll, status)
    VALUES (?, 1, ?, ?, 'active') RETURNING id, room_id, banker_is_bot, initial_bankroll, hands_played, status`, [roomId, bankroll, bankroll]);
  await snapshotShanFees(tx, turn.id);
  await snapshotShanRates(tx, turn.id, roomId);
  await snapshotMinimumBetPercent(tx, turn.id);
  return turn;
}

// Internal building block for a funded bot: the caller must own the transaction.
// It is deliberately not exposed through the local virtual-bot endpoint.
export async function startFundedBotBanker(tx, { roomId, userId, seatPassed = false }) {
  const turn = await startTestBotBanker(tx, { roomId, userId, seatPassed });
  await moveShanHouseFunds(tx, { requestId: `shan_house_hold_turn_${turn.id}`, type: 'bankroll_hold',
    amount: turn.initial_bankroll, turnId: turn.id });
  // Upserts, here and in the three turn snapshots: turn ids start again at 1 when the game tables are
  // cleared, and a row left by an old turn of the same id must not stop this one from opening.
  await tx.execute({ sql: 'INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', args: [`shan_funded_bot_${turn.id}`, '1'] });
  return turn;
}

// Local databases upgraded to the house ledger exercise the funded path.
// Older isolated test fixtures without migration 032 retain the virtual bot.
export async function startLocalBotBanker(tx, options) {
  const ledger = await one(tx, "SELECT key FROM settings WHERE key = 'shan_house_ledger_enabled' AND value = '1'");
  return ledger ? startFundedBotBanker(tx, options) : startTestBotBanker(tx, options);
}

export async function finishTestBotBanker(tx, turnId, { emptyRoom = false } = {}) {
  const turn = await one(tx, `SELECT * FROM shan_banker_turns WHERE id = ? AND banker_is_bot = 1 AND status = 'active'`, [turnId]);
  if (!turn) throw notFound('Active bot turn not found');
  if (emptyRoom && await one(tx, 'SELECT user_id FROM shan_room_members WHERE room_id = ? LIMIT 1', [turn.room_id])) throw badRequest('Room is not empty');
  if (!emptyRoom && turn.hands_played < 5 && !bankerTurnIsOver(turn.remaining_bankroll)) throw badRequest('Banker turn is not complete');
  if (emptyRoom) await tx.execute({ sql: `UPDATE shan_hands SET status = 'settled', settled_at = datetime('now')
    WHERE turn_id = ? AND status = 'betting' AND NOT EXISTS (SELECT 1 FROM shan_bets b WHERE b.hand_id = shan_hands.id AND b.status = 'held')`, args: [turnId] });
  if (await one(tx, `SELECT h.id FROM shan_hands h WHERE h.turn_id = ? AND
    (h.status <> 'settled' OR EXISTS (SELECT 1 FROM shan_bets b WHERE b.hand_id = h.id AND b.status = 'held')) LIMIT 1`, [turnId])) throw badRequest('Hand is not settled');
  const fees = await shanTurnFees(tx, turnId);
  const { commission, bankerReturn } = closeBankerTurn(bankerPutIn(turn), turn.remaining_bankroll, fees.banker_profit_fee_percent);
  const funded = await one(tx, 'SELECT value FROM settings WHERE key = ?', [`shan_funded_bot_${turnId}`]);
  if (funded && bankerReturn) await moveShanHouseFunds(tx, { requestId: `shan_house_return_turn_${turnId}`,
    type: 'bankroll_return', amount: bankerReturn, turnId });
  if (funded && commission) await moveShanHouseFunds(tx, { requestId: `shan_house_fee_turn_${turnId}`,
    type: 'fee', amount: commission, turnId });
  await tx.execute({ sql: `UPDATE shan_banker_turns SET status = 'finished', commission = ?, finished_at = datetime('now') WHERE id = ?`, args: [commission, turnId] });
  return { turnId, bankerReturn, commission };
}

// These primitives are internal and require a single caller-owned write transaction.
export async function startHumanBanker(tx, { roomId, userId, bankroll }) {
  if (![roomId, userId, bankroll].every(Number.isSafeInteger) || roomId < 1 || userId < 1 || bankroll < 50) throw badRequest('Invalid banker bankroll');
  // In a normal room the admin's figure is the figure: the players were shown it, and the minimum
  // bet is worked out from it, so a client offering anything else is out of date.
  const fixed = await roomBankerBankroll(tx, roomId);
  if (fixed !== null && bankroll !== fixed) throw badRequest(`ဤကစားခန်းတွင် ဒိုင်တည်ငွေ ${fixed} point အတိအကျ ဖြစ်ရမည်`);
  const maxMult = maxShanMultiplier(await ratesForShanRoom(tx, roomId));
  if (!canCoverMinimumBet(bankroll, bankroll, await currentMinimumBetPercent(tx), maxMult)) {
    throw badRequest('Bankroll cannot cover the minimum bet');
  }
  const member = await one(tx, `SELECT u.id FROM users u JOIN shan_room_members m ON m.user_id = u.id
    JOIN shan_rooms r ON r.id = m.room_id WHERE u.id = ? AND u.role IN ('user', 'agent', 'master') AND u.status = 'active' AND r.id = ? AND r.status = 'open'`, [userId, roomId]);
  if (!member) throw notFound('Room or user not found');
  if (await one(tx, `SELECT id FROM shan_banker_turns WHERE room_id = ? AND status = 'active'`, [roomId])) throw badRequest('Banker turn already active');
  const next = await nextBanker(tx, roomId);
  if (next && (next.is_bot || next.user_id !== userId)) throw badRequest('It is another banker\'s turn');
  await applyGamePoints(tx, userId, -bankroll, 'bet', { note: `Shan room ${roomId}: banker bankroll` });
  const turn = await one(tx, `INSERT INTO shan_banker_turns(room_id, banker_user_id, banker_is_bot, initial_bankroll, remaining_bankroll, status)
    VALUES (?, ?, 0, ?, ?, 'active') RETURNING id, room_id, banker_user_id, initial_bankroll, remaining_bankroll, hands_played, status`, [roomId, userId, bankroll, bankroll]);
  await snapshotShanFees(tx, turn.id);
  await snapshotShanRates(tx, turn.id, roomId);
  await snapshotMinimumBetPercent(tx, turn.id);
  return turn;
}

// မတည်ငွေ ထပ်ထည့်မည် — more money onto the bankroll, at any point in the turn.
//
// Only the player banking it, and only where the room lets the banker name their own stake: in a
// ရိုးရိုး public room the admin's figure is the figure, the same for every banker, so there is
// nothing to add to.
//
// It may be done with a hand open, mid-deal included: the only thing more money behind the table
// changes for a bettor is that a win can be paid in full (settlePlayerWin caps the payout at the
// bankroll), so it is never against them. Two things it deliberately leaves alone:
//
//   * initial_bankroll, because the bettors' minimum bet is 10% of it and has to stay what they
//     were shown when they sat down;
//   * the banker's own money at the end — the extra is remembered in topped_up, so closing the turn
//     charges the profit fee on winnings alone.
//
// Once the bankroll reaches nought the turn is over and settled on the spot (shan-deal.js), so
// there is no topping up a turn that has already ended.
export async function topUpBankerBankroll(tx, { turnId, userId, points }) {
  if (![turnId, userId, points].every(Number.isSafeInteger) || turnId < 1 || userId < 1) throw badRequest('Invalid top-up');
  if (points < 50 || points > 1000000000) throw badRequest('ထပ်ထည့်ငွေ အနည်းဆုံး 50 point ဖြစ်ရမည်');
  const turn = await one(tx, `SELECT id, room_id, banker_user_id, initial_bankroll, remaining_bankroll, topped_up, hands_played
    FROM shan_banker_turns WHERE id = ? AND status = 'active' AND banker_is_bot = 0 AND banker_taken_over = 0`, [turnId]);
  if (!turn) throw notFound('Active banker turn not found');
  if (turn.banker_user_id !== userId) throw forbidden('ဒိုင်လုပ်သူသာ မတည်ငွေ ထပ်ထည့်နိုင်သည်');
  if ((await roomBankerBankroll(tx, turn.room_id)) !== null) {
    throw badRequest('အများသုံး ကစားခန်းတွင် ဒိုင်တည်ငွေ အတိအကျ ဖြစ်ရမည် — ထပ်ထည့်လို့ မရပါ');
  }
  const total = turn.remaining_bankroll + points;
  if (!Number.isSafeInteger(total)) throw badRequest('ထပ်ထည့်ငွေ များလွန်းပါသည်');
  await applyGamePoints(tx, userId, -points, 'bet', { note: `Shan turn ${turnId}: banker bankroll top-up` });
  await tx.execute({ sql: 'UPDATE shan_banker_turns SET remaining_bankroll = remaining_bankroll + ?, topped_up = topped_up + ? WHERE id = ?',
    args: [points, points, turnId] });
  return { turn_id: turnId, added: points, remaining_bankroll: total, topped_up: Number(turn.topped_up) + points,
    initial_bankroll: turn.initial_bankroll, hands_played: turn.hands_played };
}

export async function finishHumanBanker(tx, turnId, { force = false, emptyRoom = false } = {}) {
  if (!Number.isSafeInteger(turnId) || turnId < 1) throw badRequest('Invalid banker turn');
  const turn = await one(tx, `SELECT * FROM shan_banker_turns WHERE id = ? AND banker_is_bot = 0 AND status = 'active'`, [turnId]);
  if (!turn) throw notFound('Active banker turn not found');
  if (turn.banker_taken_over) throw badRequest('Banker has been replaced');
  // emptyRoom: the banker is alone in a private room and is walking out — refund the bankroll.
  if (emptyRoom && await one(tx, 'SELECT user_id FROM shan_room_members WHERE room_id = ? AND user_id <> ? LIMIT 1',
    [turn.room_id, turn.banker_user_id])) {
    throw badRequest('Room is not empty');
  }
  // force / emptyRoom: end where the turn stands. Settled hands are still checked below — only the
  // "five hands or broke" rule is waived.
  if (!force && !emptyRoom && turn.hands_played < 5 && !bankerTurnIsOver(turn.remaining_bankroll)) {
    throw badRequest('Banker turn is not complete');
  }
  if (emptyRoom) {
    await tx.execute({ sql: `UPDATE shan_hands SET status = 'settled', settled_at = datetime('now')
      WHERE turn_id = ? AND status = 'betting'
        AND NOT EXISTS (SELECT 1 FROM shan_bets b WHERE b.hand_id = shan_hands.id AND b.status = 'held')`, args: [turnId] });
  }
  const unsettled = await one(tx, `SELECT h.id FROM shan_hands h WHERE h.turn_id = ? AND
    (h.status <> 'settled' OR EXISTS (SELECT 1 FROM shan_bets b WHERE b.hand_id = h.id AND b.status = 'held')) LIMIT 1`, [turnId]);
  if (unsettled) throw badRequest('Hand is not settled');
  const fees = await shanTurnFees(tx, turnId);
  const { commission, bankerReturn } = closeBankerTurn(bankerPutIn(turn), turn.remaining_bankroll, fees.banker_profit_fee_percent);
  await creditShanHouseFee(tx, { amount: commission, requestId: `shan_house_human_fee_turn_${turnId}`, turnId, note: `Banker profit fee for turn ${turnId}` });
  if (bankerReturn) await applyGamePoints(tx, turn.banker_user_id, bankerReturn, 'refund', {
    note: emptyRoom
      ? `Shan banker turn ${turnId}: solo leave bankroll return; fee ${commission}`
      : `Shan banker turn ${turnId}: bankroll return; fee ${commission}`,
  });
  await tx.execute({ sql: `UPDATE shan_banker_turns SET status = 'finished', commission = ?, finished_at = datetime('now') WHERE id = ?`, args: [commission, turnId] });
  return { turnId, bankerReturn, commission };
}

// Settle an accepted disconnect takeover once, returning the remaining
// bankroll to its owner after the normal profit fee.
export async function finishDisconnectedBanker(tx, turnId) {
  const turn = await one(tx, `SELECT * FROM shan_banker_turns WHERE id = ? AND banker_is_bot = 0
    AND banker_taken_over = 1 AND rules_accepted_at IS NOT NULL AND status = 'active'`, [turnId]);
  if (!turn) throw notFound('Disconnected banker turn not found');
  const unsettled = await one(tx, `SELECT h.id FROM shan_hands h WHERE h.turn_id = ? AND
    (h.status <> 'settled' OR EXISTS (SELECT 1 FROM shan_bets b WHERE b.hand_id = h.id AND b.status = 'held')) LIMIT 1`, [turnId]);
  if (unsettled) throw badRequest('Hand is not settled');
  const fees = await shanTurnFees(tx, turnId);
  const { commission, bankerReturn } = closeBankerTurn(bankerPutIn(turn), turn.remaining_bankroll, fees.banker_profit_fee_percent);
  await creditShanHouseFee(tx, { amount: commission, requestId: `shan_house_human_fee_turn_${turnId}`,
    turnId, note: `Banker profit fee for disconnected turn ${turnId}` });
  if (bankerReturn) await applyGamePoints(tx, turn.banker_user_id, bankerReturn, 'refund', { note: `Shan disconnected banker turn ${turnId}: bankroll return; fee ${commission}` });
  await tx.execute({ sql: `UPDATE shan_banker_turns SET status = 'finished', commission = ?, forfeited_bankroll = 0,
    finished_at = datetime('now') WHERE id = ?`, args: [commission, turnId] });
  return { turnId, bankerReturn, commission };
}
