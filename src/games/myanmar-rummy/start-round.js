import { all, one } from '../../db.js';
import { requirePrivateRoomTime } from '../../services/private-room-rent.js';
import { badRequest, forbidden, notFound } from '../../errors.js';
import { applyGamePoints, gamePointsEnabled } from '../../services/game-points.js';
import { newRummyRound } from './engine.js';
import { validateRummyRoomSettings } from './rooms.js';
import { insertRummyRound, writeRummyRound, readRummyRound } from './store.js';
import { findCompleteRummyHand, rummyRequirePure } from './melds.js';
import { settleRummyNormalWin } from './settle-round.js';
import { estimateRummyReserve, inspectRummyWallets } from './wallet.js';
import { fillRummyBotSeats, fundRummyBot, rummyBotIds } from './bot-accounts.js';
import { readRummySettings } from './settings.js';

// Internal prototype; the caller MUST use one write transaction for this entire function. No route
// calls it. It is fail-closed until an explicit server-owned money-ready flag exists. That flag must
// not be enabled in production until wallet release/settlement and all rules are complete.
export async function startRummyRoundWithHolds(tx, { roomId, userId, adminPolicy, now = Date.now(), deck }) {
  await requirePrivateRoomTime(tx, 'rummy', roomId, now);
  const ready = await one(tx, "SELECT value FROM settings WHERE key = 'myanmar_rummy_money_ready'");
  if (ready?.value !== '1') throw badRequest('ပိုကာ ငွေရှင်းစနစ် မပြီးသေးပါ');
  if (!await gamePointsEnabled(tx)) throw badRequest('Game point wallet မဖွင့်ရသေးပါ');
  const room = await one(tx, "SELECT id, owner_id, kind, seats, settings_json FROM myanmar_rummy_rooms WHERE id = ? AND status = 'open'", [roomId]);
  if (!room) throw notFound('Room not found');
  if (room.kind === 'public') {
    await fillRummyBotSeats(tx, roomId);
    room.seats = Math.max(4, Number(room.seats));
  }
  const members = await all(tx, `SELECT m.user_id, u.status, u.role FROM myanmar_rummy_members m
    JOIN users u ON u.id = m.user_id WHERE m.room_id = ? ORDER BY m.joined_at, m.user_id`, [roomId]);
  let players = members.map((row) => Number(row.user_id));
  if (!players.includes(userId)) throw forbidden('ထိုင်ထားသူသာ ပွဲစနိုင်သည်');
  if (room.kind === 'private' && Number(room.owner_id) !== userId) throw forbidden('စားပွဲဖွင့်သူသာ ပွဲစနိုင်သည်');
  if (players.length < 3 || players.length > Number(room.seats) || players.length > 6 ||
      members.some((row) => row.status !== 'active' || !['user', 'agent', 'master'].includes(row.role))) {
    throw badRequest('ကစားသမား ၃ ဦးမှ ၆ ဦးအထိ လိုအပ်ပါသည်');
  }
  if (await one(tx, `SELECT id FROM myanmar_rummy_rounds WHERE room_id = ? AND
    phase IN ('turn_draw', 'turn_discard', 'scoring_pending', 'needs_resolution')`, [roomId])) {
    throw badRequest('ဤစားပွဲတွင် ပွဲရှိပြီးဖြစ်သည်');
  }
  // After a normal win, the winner opens the next deal (ဖဲဆွဲ / အထက်ဖဲ စား).
  const previous = await one(tx, `SELECT state_json FROM myanmar_rummy_rounds
    WHERE room_id = ? AND phase = 'settled' ORDER BY id DESC LIMIT 1`, [roomId]);
  if (previous?.state_json) {
    try {
      const prior = JSON.parse(previous.state_json);
      const winnerId = prior?.settlement?.kind === 'normal_win'
        ? Number(prior.settlement.winnerId ?? prior.winnerId)
        : null;
      if (winnerId && players.includes(winnerId)) {
        const at = players.indexOf(winnerId);
        players = [...players.slice(at), ...players.slice(0, at)];
      }
    } catch { /* keep join order if prior state is unreadable */ }
  }
  const settings = validateRummyRoomSettings(JSON.parse(room.settings_json), adminPolicy);
  const feePercent = Number((await readRummySettings(tx)).house_fee_percent ?? 5);
  const { reserve } = estimateRummyReserve({ playerCount: players.length, gameFee: settings.gameFee,
    loneRate: settings.loneRate, loneCards: settings.loneCards, feePercent });
  const reservations = players.map((id) => ({ userId: id, required: reserve }));
  const state = newRummyRound({ players, now, deck,
    rules: { requirePure: rummyRequirePure(players.length), allowAllJokers: settings.allowAllJokers,
      maxJokersPerMeld: settings.maxJokersPerMeld, allowDiscardDrawn: settings.allowDiscardDrawn,
      minPureRuns: settings.minPureRuns ?? 1,
      wrongShowContinues: settings.wrongShowContinues === true,
      gameFee: settings.gameFee, loneRate: settings.loneRate, loneCards: settings.loneCards,
      houseFeePercent: feePercent,
      specialDiscardVersion: 1 } });
  const round = await insertRummyRound(tx, roomId, state);
  const bots = room.kind === 'public' ? await rummyBotIds(tx, roomId) : [];
  for (const player of reservations.filter(player => bots.includes(player.userId))) {
    await fundRummyBot(tx, Number(round.id), player.userId, player.required);
  }
  if (!(await inspectRummyWallets(tx, reservations)).ready) throw badRequest('ကစားသူတစ်ဦး၏ game point မလုံလောက်ပါ');
  for (const player of reservations) {
    if (player.required > 0) await applyGamePoints(tx, player.userId, -player.required, 'bet', {
      requestId: `rummy_hold_${round.id}_${player.userId}`,
      note: `ပိုကာ round ${round.id}: reserved game points`,
    });
    await tx.execute({ sql: 'INSERT INTO myanmar_rummy_reservations(round_id,user_id,points) VALUES (?,?,?)',
      args: [round.id, player.userId, player.required] });
    await tx.execute({ sql: 'INSERT INTO myanmar_rummy_presence(round_id,user_id,last_seen_ms) VALUES (?,?,?)',
      args: [round.id, player.userId, now] });
  }
  // Simultaneous complete opening hands are resolved in deal order.
  for (const player of players) {
    const result = findCompleteRummyHand(state.hands[player].map(card => card.id), state.rules);
    if (result.status === 'search_limit') throw new Error('rummy_auto_win_search_limit');
    if (result.status !== 'found') continue;
    const next = structuredClone(state);
    next.phase = 'scoring_pending'; next.revision++; next.winnerId = player;
    next.winningGroups = result.groups; next.autoInitialWin = true; next.turnUserId = null;
    await writeRummyRound(tx, Number(round.id), state.revision, next);
    await settleRummyNormalWin(tx, Number(round.id));
    return { roundId: Number(round.id), state: (await readRummyRound(tx, Number(round.id))).state };
  }
  return { roundId: Number(round.id), state };
}
