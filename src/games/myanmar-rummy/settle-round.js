import { all, one } from '../../db.js';
import { badRequest, notFound } from '../../errors.js';
import { applyGamePoints, gamePointsEnabled } from '../../services/game-points.js';
import { creditShanHouseFee } from '../../services/shan-house-wallet.js';
import { countIndicatorLoneUnits, countLoneCardUnits } from './lone-cards.js';
import { validateRummyDeclaration } from './melds.js';
import { previewWinnerSettlement, previewWrongShowSettlement } from './settlement-preview.js';
import { noWinnerFee, rummyHouseFee } from './compensation.js';
import { readRummySettings } from './settings.js';
import { readRummyRound, writeRummyRound } from './store.js';
import { createRummyDeck } from './cards.js';
import { rummyBotIds, returnRummyBot } from './bot-accounts.js';

// Caller owns one write transaction covering this whole function. Invoked from applyRummyAction
// and recovery workers when myanmar_rummy_money_ready=1; keep the flag off until reserves are proved.
export async function settleRummyNormalWin(tx, roundId) {
  return settleRound(tx, roundId, 'normal_win');
}

export async function settleRummyWrongShow(tx, roundId) {
  return settleRound(tx, roundId, 'wrong_show');
}

export async function settleRummyNoWinner(tx, roundId) {
  return settleRound(tx, roundId, 'no_winner');
}

export async function settleRummyAbandonment(tx, roundId) {
  return settleRound(tx, roundId, 'abandonment');
}

async function settleRound(tx, roundId, kind) {
  const enabled = await one(tx, "SELECT value FROM settings WHERE key = 'myanmar_rummy_money_ready'");
  if (enabled?.value !== '1' || !await gamePointsEnabled(tx)) throw badRequest('ပိုကာ ငွေရှင်းစနစ် မဖွင့်ရသေးပါ');
  const round = await readRummyRound(tx, roundId);
  if (!round) throw notFound('Round not found');
  const state = round.state;
  if (state.phase === 'settled' && state.settlement?.kind === kind) {
    return { replay: true, settlement: state.settlement };
  }
  const declarer = kind === 'normal_win' ? state.winnerId : kind === 'wrong_show' ? state.wrongShowBy : kind === 'abandonment' ? state.abandonedBy : null;
  const wrongShowOffenders = (state.wrongShowHistory ?? []).map((entry) => entry.userId);
  const historyMatches = state.eliminated.length === wrongShowOffenders.length &&
    state.eliminated.every((id) => wrongShowOffenders.includes(id));
  if (state.phase !== 'scoring_pending' ||
      (['normal_win', 'wrong_show'].includes(kind) && (!state.players.includes(declarer) ||
        (state.muck.length !== 1 && !(kind === 'normal_win' && state.autoInitialWin === true && state.muck.length === 0)))) ||
      (kind === 'abandonment' && (!state.players.includes(declarer) || state.reason !== 'abandonment' ||
        state.winnerId !== null || state.muck.length !== 0 || state.eliminated.length !== 0)) ||
      (kind === 'no_winner' && (state.reason !== 'stock_exhausted' || state.stock.length !== 0 ||
        state.muck.length !== 0 || state.winnerId !== null ||
        (state.eliminated.length !== 0 && !historyMatches))) ||
      (kind === 'normal_win' && state.eliminated.length !== 0 && !historyMatches) ||
      (kind === 'wrong_show' && (state.reason !== 'wrong_show' || state.winnerId !== null ||
        state.eliminated.length < 1 || state.eliminated.at(-1) !== declarer || !historyMatches))) {
    throw badRequest('ဤပွဲအတွက် ငွေရှင်းစည်းမျဉ်း မသတ်မှတ်ရသေးပါ');
  }
  const folded = state.foldedCards ?? [];
  const cardIds = [...state.players.flatMap((userId) => state.hands[userId] ?? []),
    ...state.stock, ...state.discard, ...state.muck, ...folded,
    ...(state.lowerIndicator ? [state.lowerIndicator] : [])].map((card) => card?.id);
  const expectedCards = new Set(createRummyDeck().map((card) => card.id));
  const validHands = state.players.every((userId) => state.hands[userId]?.length === 13 ||
    (state.rules.specialDiscardVersion === 1 && state.skipDiscard?.[userId] === true && state.hands[userId]?.length === 12) ||
    (kind === 'abandonment' && userId === state.turnUserId && state.hands[userId]?.length === 14));
  if (!validHands || cardIds.length !== 108 ||
      new Set(cardIds).size !== 108 || cardIds.some((id) => !expectedCards.has(id))) {
    throw new Error('rummy_card_conservation_failed');
  }
  const discardId = state.muck[0]?.id;
  if (kind === 'normal_win' || kind === 'wrong_show') {
    const winningIds = state.hands[declarer].map((card) => card.id);
    const checkDiscard = state.autoInitialWin ? createRummyDeck().find(card => !winningIds.includes(card.id)).id : discardId;
    const declaration = validateRummyDeclaration({ handIds: [...winningIds, checkDiscard],
      discardId: checkDiscard, groups: kind === 'normal_win' ? state.winningGroups : state.wrongShowGroups, rules: state.rules });
    if (declaration.status !== (kind === 'normal_win' ? 'valid' : 'wrong_show')) throw new Error('rummy_invalid_persisted_declaration');
  }

  if (Boolean(state.upperIndicator) !== Boolean(state.lowerIndicator)) throw new Error('rummy_incomplete_indicators');
  const players = state.players.map((userId) => {
    const owned = [...state.hands[userId].map((card) => card.id),
      ...(['normal_win', 'wrong_show'].includes(kind) && userId === declarer && discardId ? [discardId] : [])];
    return { userId, units: countLoneCardUnits(owned, state.rules.loneCards) +
      (state.upperIndicator ? countIndicatorLoneUnits(owned, state.upperIndicator, state.lowerIndicator) : 0) };
  });
  let preview;
  if (kind === 'no_winner') {
    preview = { gameFeeTransfers: [], loneTransfers: [],
      balances: players.map(({ userId }) => ({ userId, delta: 0 })) };
    // Folded wrong-show offenders still pay the game fee to everyone else; WIN WIN keeps no လုံးဖဲ.
    for (const offenderId of wrongShowOffenders) {
      const part = previewWrongShowSettlement({
        players: players.map(({ userId }) => ({ userId, units: 0 })),
        offenderId, gameFee: state.rules.gameFee, loneRate: 0,
      });
      preview.gameFeeTransfers.push(...part.gameFeeTransfers);
      for (const { userId, delta } of part.balances) {
        const row = preview.balances.find((entry) => entry.userId === userId);
        row.delta += delta;
      }
    }
  } else if (kind === 'normal_win') {
    preview = previewWinnerSettlement({
      players, winnerId: declarer, gameFee: state.rules.gameFee, loneRate: state.rules.loneRate,
      hadWrongShow: wrongShowOffenders.length > 0, wrongShowOffenders,
    });
  } else {
    // Final wrong show (table cannot continue): charge every folded offender, လုံးဖဲ once.
    preview = previewWrongShowSettlement({
      players, offenderId: declarer, gameFee: state.rules.gameFee, loneRate: state.rules.loneRate,
    });
    for (const offenderId of wrongShowOffenders.filter((id) => id !== declarer)) {
      const part = previewWrongShowSettlement({
        players: players.map(({ userId }) => ({ userId, units: 0 })),
        offenderId, gameFee: state.rules.gameFee, loneRate: 0,
      });
      preview.gameFeeTransfers.push(...part.gameFeeTransfers);
      for (const { userId, delta } of part.balances) {
        const row = preview.balances.find((entry) => entry.userId === userId);
        row.delta += delta;
      }
    }
  }
  // Prefer the % snapshotted at deal so a mid-round admin change cannot rewrite this settle.
  const feePercent = Number(state.rules?.houseFeePercent
    ?? (await readRummySettings(tx)).house_fee_percent
    ?? 5);
  const ledgerOn = Boolean(await one(tx, "SELECT key FROM settings WHERE key = 'shan_house_ledger_enabled' AND value = '1'"));
  // no_winner / wrong_show / abandonment: flat cut of gameFee per seat. normal_win: % of each seat's win.
  const flatFee = kind === 'normal_win' ? 0 : noWinnerFee(state.rules.gameFee, feePercent).fee;
  // Flat no-winner fees still require the house ledger (nowhere else to put them).
  if (flatFee > 0 && !ledgerOn) throw new Error('rummy_house_ledger_unavailable');
  const holds = await all(tx, 'SELECT user_id, points FROM myanmar_rummy_reservations WHERE round_id = ?', [roundId]);
  const reserved = new Map(holds.map((row) => [Number(row.user_id), Number(row.points)]));
  if (reserved.size !== players.length || players.some((player) => !reserved.has(player.userId))) {
    throw new Error('rummy_reservations_incomplete');
  }
  const feesByUser = new Map();
  for (const { userId, delta } of preview.balances) {
    const fee = kind === 'normal_win'
      ? (ledgerOn ? rummyHouseFee(delta, feePercent) : 0)
      : flatFee;
    feesByUser.set(userId, fee);
    const amount = reserved.get(userId) + delta - fee;
    if (!Number.isSafeInteger(amount) || amount < 0) {
      throw new Error('rummy_insufficient_reserved_points');
    }
  }
  const next = structuredClone(state);
  next.phase = 'settled';
  next.revision += 1;
  next.deadlineMs = null;
  // Full card faces for the table reveal and the winner's hand dialog — ids alone are not enough
  // for the phone to paint the melds after the private hand is no longer on the live table.
  const winningHand = kind === 'normal_win' ? winningHandSnapshot(state, declarer) : null;
  next.settlement = { kind, ...(kind === 'normal_win' ? { winnerId: declarer } : ['wrong_show', 'abandonment'].includes(kind) ? { offenderId: declarer } : {}),
    ...(winningHand ? { winningHand } : {}),
    loneUnits: players, feePerPlayer: flatFee, houseFeePercent: feePercent,
    feesByUser: Object.fromEntries(feesByUser), ...preview };
  // CAS happens before wallet writes but remains in the same transaction, so any failure rolls it
  // and every credit back together. Duplicate callers see the settled record, never pay twice.
  await writeRummyRound(tx, roundId, state.revision, next);
  for (const { userId, delta } of preview.balances) {
    const fee = feesByUser.get(userId) ?? 0;
    const amount = reserved.get(userId) + delta - fee;
    if (amount > 0) await applyGamePoints(tx, userId, amount, 'win', {
      requestId: `rummy_settle_${roundId}_${userId}`,
      note: `ပိုကာ round ${roundId}: release and settlement; fee ${fee}`,
    });
    if (fee) await creditShanHouseFee(tx, { amount: fee, requestId: `rummy_fee_${roundId}_user_${userId}`,
      note: `ပိုကာ round ${roundId}: house fee` });
  }
  const bots = await rummyBotIds(tx, round.roomId);
  for (const userId of state.players.filter(id => bots.includes(id))) await returnRummyBot(tx, roundId, userId);
  return { replay: false, settlement: next.settlement };
}

function winningHandSnapshot(state, winnerId) {
  const byId = new Map((state.hands[winnerId] ?? []).map((card) => [card.id, card]));
  if (state.muck[0]) byId.set(state.muck[0].id, state.muck[0]);
  const groups = (state.winningGroups ?? []).map((group) => {
    const ids = Array.isArray(group) ? group : (group?.ids ?? []);
    return ids.map((id) => structuredClone(byId.get(id))).filter(Boolean);
  }).filter((group) => group.length);
  return {
    groups,
    discard: state.muck[0] ? structuredClone(state.muck[0]) : null,
    autoInitialWin: state.autoInitialWin === true,
  };
}
