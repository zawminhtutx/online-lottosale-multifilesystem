import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRummyDeck } from '../src/games/myanmar-rummy/cards.js';
import { newRummyRound, drawRummyCard, viewRummyRound } from '../src/games/myanmar-rummy/engine.js';

const dir = mkdtempSync(join(tmpdir(), 'rummy-store-'));
process.env.TURSO_DATABASE_URL = pathToFileURL(join(dir, 'test.db')).href;
delete process.env.TURSO_AUTH_TOKEN;
process.env.JWT_SECRET = 'isolated-rummy-store-test-secret';
const { db, withTransaction } = await import('../src/db.js');
const { insertRummyRound, readRummyRound, writeRummyRound } = await import('../src/games/myanmar-rummy/store.js');
const { estimateRummyReserve, inspectRummyWallets } = await import('../src/games/myanmar-rummy/wallet.js');
const { createRummyRoom, joinRummyRoom, leaveRummyRoom } = await import('../src/games/myanmar-rummy/rooms.js');
const { startRummyRoundWithHolds } = await import('../src/games/myanmar-rummy/start-round.js');
const { settleRummyNormalWin, settleRummyWrongShow } = await import('../src/games/myanmar-rummy/settle-round.js');
const { restartRummyAfterWrongShow } = await import('../src/games/myanmar-rummy/restart-round.js');
const { applyRummyAction, suggestRummyAction } = await import('../src/games/myanmar-rummy/actions.js');
const { recoverRummyRestarts, recoverRummyDisconnects } = await import('../src/games/myanmar-rummy/recovery.js');
const { renewRummyPresence, requireRummyPresenceCurrent } = await import('../src/games/myanmar-rummy/presence.js');

test('round persistence rejects competing revisions and keeps a single active round', async () => {
  try {
    for (const path of ['db/schema.sql', 'db/seed.sql', 'db/migrations/030_shan_rooms.sql', 'db/migrations/031_shan_game_state.sql', 'db/migrations/032_shan_house_wallet.sql', 'db/migrations/045_myanmar_rummy.sql', 'db/migrations/052_public_room_presence.sql']) {
      await db.executeMultiple(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
    }
    const owner = (await db.execute("INSERT INTO users(username,password_hash,role,name) VALUES ('rummy-owner','x','user','owner') RETURNING id")).rows[0];
    const user2 = (await db.execute("INSERT INTO users(username,password_hash,role,name) VALUES ('rummy-second','x','user','second') RETURNING id")).rows[0];
    const user3 = (await db.execute("INSERT INTO users(username,password_hash,role,name) VALUES ('rummy-third','x','user','third') RETURNING id")).rows[0];
    const room = (await db.execute({ sql: "INSERT INTO myanmar_rummy_rooms(owner_id,kind,name,seats,settings_json) VALUES (?, 'private', 'test', 3, '{}') RETURNING id", args: [Number(owner.id)] })).rows[0];
    const state = newRummyRound({ players: [Number(owner.id), Number(user2.id), Number(user3.id)], turnMs: 10000, deck: createRummyDeck(), now: 1000,
      rules: { requirePure: true, allowAllJokers: false, maxJokersPerMeld: 2, allowDiscardDrawn: true } });
    const record = await withTransaction((tx) => insertRummyRound(tx, Number(room.id), state));
    await assert.rejects(withTransaction((tx) => insertRummyRound(tx, Number(room.id), state)));
    const next = drawRummyCard(state, { userId: Number(owner.id), source: 'stock', revision: 0, now: 2000 });
    await withTransaction((tx) => writeRummyRound(tx, Number(record.id), 0, next));
    await assert.rejects(withTransaction((tx) => writeRummyRound(tx, Number(record.id), 0, next)), /stale_revision/);
    const saved = await readRummyRound(db, Number(record.id));
    assert.equal(saved.state.revision, 1);
    assert.equal(saved.state.hands[owner.id].length, 14);
    assert.equal('hands' in viewRummyRound(saved.state, Number(owner.id)), false);
    assert.equal((await db.execute("SELECT value FROM settings WHERE key='schema_version'")).rows[0].value, '52');
    const reservations = state.players.map((userId) => ({ userId, required: 10 }));
    const estimate = estimateRummyReserve({ playerCount: 3, gameFee: 10, loneRate: 1,
      loneCards: { faces: [{ rank: '7', suit: 'diamonds' }, { rank: 'A', suit: 'spades' }], includeJokers: true } });
    assert.deepEqual(estimate, { reserve: 53, maxLoneUnits: 16, noWinnerFee: 1 });
    assert.throws(() => estimateRummyReserve({ playerCount: 3, gameFee: Number.MAX_SAFE_INTEGER, loneRate: 1,
      loneCards: { faces: [], includeJokers: true } }), RangeError);
    await assert.rejects(inspectRummyWallets(db, reservations), /game_point_wallet_unavailable/);
    await db.execute('CREATE TABLE game_point_wallets (user_id INTEGER PRIMARY KEY, balance INTEGER NOT NULL, updated_at TEXT)');
    await db.execute('CREATE TABLE game_point_transactions (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, delta INTEGER NOT NULL, balance_after INTEGER NOT NULL, type TEXT NOT NULL, request_id TEXT, note TEXT, UNIQUE(user_id, request_id))');
    await db.execute("INSERT INTO settings(key, value) VALUES ('game_points_enabled', '1') ON CONFLICT(key) DO UPDATE SET value = '1'");
    for (const userId of state.players) await db.execute({ sql: 'INSERT INTO game_point_wallets(user_id,balance) VALUES (?,?)', args: [userId, userId === Number(user3.id) ? 9 : 10] });
    const check = await inspectRummyWallets(db, reservations);
    assert.equal(check.ready, false);
    assert.deepEqual(check.accounts.map((account) => account.sufficient), [true, true, false]);
    assert.equal((await db.execute('SELECT SUM(balance) AS total FROM game_point_wallets')).rows[0].total, 29);

    const actor = { id: Number(owner.id), role: 'user' };
    const roomSettings = { gameFee: 10, loneRate: 1, loneCards: { faces: [{ rank: '7', suit: 'diamonds' }], includeJokers: true },
      turnSeconds: 30, requirePure: true, allowAllJokers: false, maxJokersPerMeld: 2, allowDiscardDrawn: true,
      wrongShowContinues: false };
    const policy = { maxGameFee: 100, maxLoneRate: 10, loneCards: { allowedFaces: [{ rank: '7', suit: 'diamonds' }], allowJokers: true } };
    const input = { name: 'new room', kind: 'private', seats: 3, settings: roomSettings };
    await assert.rejects(withTransaction((tx) => createRummyRoom(tx, { actor, room: { ...input, kind: 'public' }, adminPolicy: policy })), /Admin only/);
    await assert.rejects(withTransaction((tx) => createRummyRoom(tx, { actor, room: { ...input, settings: { ...roomSettings, gameFee: 101 } }, adminPolicy: policy })));
    const created = await withTransaction((tx) => createRummyRoom(tx, { actor, room: input, adminPolicy: policy }));
    const roomId = Number(created.id);
    assert.equal((await withTransaction((tx) => joinRummyRoom(tx, { roomId, userId: Number(user2.id) }))).joined, true);
    assert.equal((await withTransaction((tx) => joinRummyRoom(tx, { roomId, userId: Number(user2.id) }))).replay, true);
    await withTransaction((tx) => joinRummyRoom(tx, { roomId, userId: Number(user3.id) }));
    const extra = (await db.execute("INSERT INTO users(username,password_hash,role,name) VALUES ('rummy-extra','x','user','extra') RETURNING id")).rows[0];
    await assert.rejects(withTransaction((tx) => joinRummyRoom(tx, { roomId, userId: Number(extra.id) })), /စားပွဲပြည့်/);
    const start = () => withTransaction((tx) => startRummyRoundWithHolds(tx, { roomId, userId: actor.id, adminPolicy: policy, now: 1000 }));
    await assert.rejects(start()); // paid play is locked by default
    await db.execute("INSERT INTO settings(key, value) VALUES ('myanmar_rummy_money_ready', '1')");
    await assert.rejects(start()); // insufficient points: no holds or game are committed
    assert.equal((await db.execute({ sql: 'SELECT COUNT(*) AS n FROM myanmar_rummy_rounds WHERE room_id = ?', args: [roomId] })).rows[0].n, 0);
    assert.equal((await db.execute('SELECT SUM(balance) AS total FROM game_point_wallets')).rows[0].total, 29);
    await db.execute('UPDATE game_point_wallets SET balance = 100');
    await db.execute(`CREATE TRIGGER rummy_test_failed_hold BEFORE INSERT ON game_point_transactions
      WHEN NEW.user_id = ${Number(user3.id)} BEGIN SELECT RAISE(ABORT, 'simulated hold failure'); END`);
    await assert.rejects(start(), /simulated hold failure/);
    assert.equal((await db.execute('SELECT SUM(balance) AS total FROM game_point_wallets')).rows[0].total, 300);
    assert.equal((await db.execute('SELECT COUNT(*) AS n FROM game_point_transactions')).rows[0].n, 0);
    assert.equal((await db.execute({ sql: 'SELECT COUNT(*) AS n FROM myanmar_rummy_rounds WHERE room_id = ?', args: [roomId] })).rows[0].n, 0);
    await db.execute('DROP TRIGGER rummy_test_failed_hold');
    const started = await start();
    assert.equal(started.state.rules.gameFee, 10);
    assert.equal((await db.execute({ sql: 'SELECT COUNT(*) AS n FROM myanmar_rummy_reservations WHERE round_id = ?', args: [started.roundId] })).rows[0].n, 3);
    assert.deepEqual((await db.execute('SELECT balance FROM game_point_wallets ORDER BY user_id')).rows.map((row) => Number(row.balance)), [53, 53, 53]);
    await assert.rejects(start()); // an active round cannot take the hold twice
    assert.equal((await db.execute('SELECT COUNT(*) AS n FROM game_point_transactions')).rows[0].n, 3);
    assert.equal((await withTransaction((tx) => leaveRummyRoom(tx, { roomId, userId: Number(user2.id) }))).grace, true);
    const id = (suit, rank) => `d0:${suit}:${rank}`;
    const groups = [[id('clubs','3'), id('clubs','4'), id('clubs','5')],
      [id('diamonds','8'), id('hearts','8'), id('spades','8')],
      [id('hearts','9'), id('hearts','10'), id('hearts','J')],
      [id('spades','4'), id('spades','5'), 'joker:0', id('spades','7')]];
    const allCards = createRummyDeck();
    const byId = new Map(allCards.map((card) => [card.id, card]));
    const discardId = id('diamonds', '7');
    const owned = [...groups.flat(), discardId];
    const lowerId = id('clubs', '2');
    const upperId = discardId;
    const pool = allCards.filter((card) => !owned.includes(card.id) && card.id !== lowerId);
    const scoring = structuredClone(started.state);
    scoring.upperIndicator = byId.get(upperId);
    scoring.lowerIndicator = byId.get(lowerId);
    scoring.hands = { [actor.id]: groups.flat().map((key) => byId.get(key)),
      [Number(user2.id)]: pool.splice(0, 13), [Number(user3.id)]: pool.splice(0, 13) };
    scoring.discard = [pool.shift()];
    scoring.muck = [byId.get(discardId)];
    scoring.stock = pool;
    scoring.phase = 'scoring_pending';
    scoring.winnerId = actor.id;
    scoring.winningGroups = groups;
    scoring.deadlineMs = null;
    scoring.revision += 1;
    await withTransaction((tx) => writeRummyRound(tx, started.roundId, 0, scoring));
    const settle = () => withTransaction((tx) => settleRummyNormalWin(tx, started.roundId));
    await db.execute(`CREATE TRIGGER rummy_test_failed_payout BEFORE INSERT ON game_point_transactions
      WHEN NEW.user_id = ${Number(user3.id)} AND NEW.type = 'win' BEGIN SELECT RAISE(ABORT, 'simulated payout failure'); END`);
    await assert.rejects(settle(), /simulated payout failure/);
    assert.equal((await db.execute('SELECT SUM(balance) AS total FROM game_point_wallets')).rows[0].total, 159);
    assert.equal((await readRummyRound(db, started.roundId)).state.phase, 'scoring_pending');
    await db.execute('DROP TRIGGER rummy_test_failed_payout');
    const outcome = await settle();
    assert.equal(outcome.replay, false);
    assert.equal(outcome.settlement.loneUnits.find((row) => row.userId === actor.id).units, 3);
    assert.equal(outcome.settlement.balances.reduce((sum, row) => sum + row.delta, 0), 0);
    assert.equal((await db.execute('SELECT SUM(balance) AS total FROM game_point_wallets')).rows[0].total, 299);
    assert.equal((await settle()).replay, true);
    assert.equal((await db.execute('SELECT COUNT(*) AS n FROM game_point_transactions')).rows[0].n, 6);
    const second = await start();
    const wrong = structuredClone(scoring);
    wrong.winnerId = null;
    delete wrong.winningGroups;
    wrong.reason = 'wrong_show';
    wrong.wrongShowBy = actor.id;
    wrong.wrongShowGroups = [groups.flat()];
    wrong.wrongShowHistory = [{ userId: actor.id, groups: [groups.flat()] }];
    wrong.active = [Number(user2.id), Number(user3.id)];
    wrong.eliminated = [actor.id];
    wrong.turnUserId = null;
    await withTransaction((tx) => writeRummyRound(tx, second.roundId, 0, wrong));
    const settleWrong = () => withTransaction((tx) => settleRummyWrongShow(tx, second.roundId));
    const restart = () => withTransaction((tx) => restartRummyAfterWrongShow(tx, { previousRoundId: second.roundId, adminPolicy: policy, now: 2000 }));
    await assert.rejects(restart()); // cannot start before the wrong show is settled
    await db.execute("UPDATE settings SET value = '0' WHERE key = 'shan_house_ledger_enabled'");
    await assert.rejects(settleWrong(), /rummy_house_ledger_unavailable/);
    await db.execute("UPDATE settings SET value = '1' WHERE key = 'shan_house_ledger_enabled'");
    await db.execute("CREATE TRIGGER rummy_test_failed_fee BEFORE INSERT ON shan_house_transactions BEGIN SELECT RAISE(ABORT, 'simulated fee failure'); END");
    await assert.rejects(settleWrong(), /simulated fee failure/);
    assert.equal((await readRummyRound(db, second.roundId)).state.phase, 'scoring_pending');
    assert.equal((await db.execute('SELECT balance FROM shan_house_wallet WHERE id=1')).rows[0].balance, 1);
    assert.equal((await db.execute('SELECT SUM(balance) AS total FROM game_point_wallets')).rows[0].total, 158);
    await db.execute('DROP TRIGGER rummy_test_failed_fee');
    const wrongOutcome = await settleWrong();
    assert.equal(wrongOutcome.settlement.feePerPlayer, 1);
    assert.equal(wrongOutcome.settlement.gameFeeTransfers.length, 2);
    assert.equal(wrongOutcome.settlement.loneUnits.find((row) => row.userId === actor.id).units, 3);
    assert.equal((await db.execute('SELECT SUM(balance) AS total FROM game_point_wallets')).rows[0].total, 296);
    assert.equal((await db.execute('SELECT balance FROM shan_house_wallet WHERE id=1')).rows[0].balance, 4);
    assert.equal((await settleWrong()).replay, true);
    assert.equal((await db.execute('SELECT COUNT(*) AS n FROM shan_house_transactions')).rows[0].n, 4);
    const originalBalance = Number((await db.execute({ sql: 'SELECT balance FROM game_point_wallets WHERE user_id=?', args: [actor.id] })).rows[0].balance);
    await db.execute({ sql: 'UPDATE game_point_wallets SET balance=0 WHERE user_id=?', args: [actor.id] });
    await assert.rejects(restart()); // insufficient funds do not undo the completed settlement
    assert.equal((await readRummyRound(db, second.roundId)).state.phase, 'settled');
    assert.equal((await db.execute('SELECT balance FROM shan_house_wallet WHERE id=1')).rows[0].balance, 4);
    await db.execute({ sql: 'UPDATE game_point_wallets SET balance=? WHERE user_id=?', args: [originalBalance, actor.id] });
    const replacement = await restart();
    assert.equal(replacement.state.phase, 'turn_draw');
    assert.notEqual(replacement.roundId, second.roundId);
    assert.deepEqual(new Set(replacement.state.players), new Set(second.state.players));
    assert.deepEqual(await restart(), { replay: true, roundId: replacement.roundId });
    assert.equal((await db.execute('SELECT COUNT(*) AS n FROM myanmar_rummy_restarts')).rows[0].n, 1);
    const act = (userId, action, revision) => withTransaction((tx) => applyRummyAction(tx,
      { roundId: replacement.roundId, userId, action, revision, now: 2001 }));
    await assert.rejects(act(Number(extra.id), { type: 'draw', source: 'stock' }, 0), /Not a round participant/);
    await assert.rejects(act(Number(user2.id), { type: 'draw', source: 'stock' }, 0), /invalid_turn/);
    const drew = await act(actor.id, { type: 'draw', source: 'stock' }, 0);
    assert.equal(drew.view.myHand.length, 14);
    assert.equal('hands' in drew.view, false);
    assert.equal('stock' in drew.view, false);
    await assert.rejects(act(actor.id, { type: 'draw', source: 'stock' }, 0), /stale_revision/);
    await assert.rejects(withTransaction((tx) => suggestRummyAction(tx, { roundId: replacement.roundId, userId: Number(user2.id) })), /invalid_turn/);
    const suggestion = await withTransaction((tx) => suggestRummyAction(tx, { roundId: replacement.roundId, userId: actor.id }));
    assert.ok(['found', 'not_found', 'search_limit'].includes(suggestion.status));
    const discarded = await act(actor.id, { type: 'discard', cardId: drew.view.myHand[0].id }, 1);
    assert.equal(discarded.view.myHand.length, 13);
    assert.equal(discarded.view.revision, 2);
    assert.equal((await withTransaction((tx) => leaveRummyRoom(tx, { roomId, userId: actor.id }))).grace, true);
    const declareState = structuredClone(scoring);
    declareState.hands[actor.id].push(declareState.muck.pop());
    declareState.phase = 'turn_discard';
    declareState.turnUserId = actor.id;
    declareState.deadlineMs = 32000;
    declareState.revision = 3;
    declareState.winnerId = null;
    delete declareState.winningGroups;
    await withTransaction((tx) => writeRummyRound(tx, replacement.roundId, 2, declareState));
    const declared = await act(actor.id, { type: 'declare', discardId, groups: [groups.flat()] }, 3);
    assert.equal(declared.view.phase, 'settled');
    assert.equal(declared.settlement.kind, 'wrong_show');
    assert.equal(declared.restartRequired, true);
    assert.equal((await db.execute('SELECT balance FROM shan_house_wallet WHERE id=1')).rows[0].balance, 7);
    await assert.rejects(act(actor.id, { type: 'declare', discardId, groups: [groups.flat()] }, 3));
    assert.equal((await db.execute('SELECT balance FROM shan_house_wallet WHERE id=1')).rows[0].balance, 7);
    await db.execute({ sql: "INSERT INTO settings(key,value) VALUES ('myanmar_rummy_settings',?)", args: [JSON.stringify({ enabled: true, policy })] });
    await recoverRummyRestarts(3000);
    const recovered = (await db.execute({ sql: 'SELECT next_round_id FROM myanmar_rummy_restarts WHERE previous_round_id=?', args: [replacement.roundId] })).rows[0];
    assert.ok(recovered);
    assert.equal((await readRummyRound(db, Number(recovered.next_round_id))).state.phase, 'turn_draw');
    await recoverRummyRestarts(3000);
    assert.equal((await db.execute({ sql: 'SELECT COUNT(*) AS n FROM myanmar_rummy_restarts WHERE previous_round_id=?', args: [replacement.roundId] })).rows[0].n, 1);
    const finalRoundId = Number(recovered.next_round_id);
    const finalState = (await readRummyRound(db, finalRoundId)).state;
    // WIN WIN only when stock is empty and the discard cannot recycle (≤1 card left face-up).
    // Park surplus cards as folded so hands stay 13 and the 108-card invariant holds.
    const surplus = [...finalState.stock, ...finalState.discard.slice(0, -1)];
    finalState.stock = [];
    finalState.discard = finalState.discard.slice(-1);
    finalState.discardOwners = [finalState.lastDiscardBy ?? null];
    finalState.foldedCards = [...(finalState.foldedCards ?? []), ...surplus];
    finalState.revision = 1;
    await withTransaction((tx) => writeRummyRound(tx, finalRoundId, 0, finalState));
    const finalActor = finalState.turnUserId;
    const houseBefore = Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id=1')).rows[0].balance);
    const endWinWin = () => withTransaction((tx) => applyRummyAction(tx, { roundId: finalRoundId, userId: finalActor,
      action: { type: 'draw', source: 'stock' }, revision: 1, now: 3001 }));
    await db.execute("CREATE TRIGGER rummy_test_winwin_failure BEFORE INSERT ON shan_house_transactions BEGIN SELECT RAISE(ABORT, 'winwin fee failure'); END");
    await assert.rejects(endWinWin(), /winwin fee failure/);
    assert.equal((await readRummyRound(db, finalRoundId)).state.phase, 'turn_draw');
    assert.equal(Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id=1')).rows[0].balance), houseBefore);
    await db.execute('DROP TRIGGER rummy_test_winwin_failure');
    const winWin = await endWinWin();
    assert.equal(winWin.settlement.kind, 'no_winner');
    assert.equal(winWin.settlement.feePerPlayer, 1);
    assert.deepEqual(winWin.settlement.loneTransfers, []);
    assert.deepEqual(winWin.settlement.gameFeeTransfers, []);
    assert.ok(winWin.settlement.balances.every((row) => row.delta === 0));
    assert.equal(Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id=1')).rows[0].balance), houseBefore + 3);
    await assert.rejects(endWinWin());
    assert.equal(Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id=1')).rows[0].balance), houseBefore + 3);
    await db.execute('UPDATE game_point_wallets SET balance=100');
    const disconnectRound = await start();
    await withTransaction((tx) => applyRummyAction(tx, { roundId: disconnectRound.roundId, userId: actor.id,
      action: { type: 'draw', source: 'stock' }, revision: 0, now: 1001 }));
    for (const userId of [actor.id, Number(user3.id)]) await db.execute({
      sql: 'UPDATE myanmar_rummy_presence SET last_seen_ms=? WHERE round_id=? AND user_id=?', args: [180999, disconnectRound.roundId, userId] });
    await recoverRummyDisconnects(180999);
    assert.equal((await readRummyRound(db, disconnectRound.roundId)).state.phase, 'turn_discard');
    await withTransaction((tx) => renewRummyPresence(tx, disconnectRound.roundId, Number(user2.id), 180999));
    await recoverRummyDisconnects(181000);
    assert.equal((await readRummyRound(db, disconnectRound.roundId)).state.phase, 'turn_discard');
    await db.execute({ sql: 'UPDATE myanmar_rummy_presence SET last_seen_ms=? WHERE round_id=? AND user_id=?',
      args: [1000, disconnectRound.roundId, Number(user2.id)] });
    await assert.rejects(withTransaction((tx) => renewRummyPresence(tx, disconnectRound.roundId, Number(user2.id), 181000)));
    await assert.rejects(withTransaction((tx) => requireRummyPresenceCurrent(tx, disconnectRound.roundId, 181000)));
    const beforeAbandonFee = Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id=1')).rows[0].balance);
    await recoverRummyDisconnects(181000);
    const abandoned = (await readRummyRound(db, disconnectRound.roundId)).state;
    assert.equal(abandoned.phase, 'settled');
    assert.equal(abandoned.settlement.kind, 'abandonment');
    assert.equal(abandoned.settlement.offenderId, Number(user2.id));
    assert.equal(abandoned.hands[actor.id].length, 14);
    assert.equal(abandoned.settlement.gameFeeTransfers.length, 2);
    assert.equal(abandoned.settlement.feePerPlayer, 1);
    assert.equal(Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id=1')).rows[0].balance), beforeAbandonFee + 3);
    await recoverRummyDisconnects(181001);
    assert.equal(Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id=1')).rows[0].balance), beforeAbandonFee + 3);
    // Abandonment never auto-restarts; the next round only starts when a player presses start.
    const roundsBeforeRestart = Number((await db.execute({
      sql: 'SELECT COUNT(*) AS n FROM myanmar_rummy_rounds WHERE room_id=?', args: [roomId],
    })).rows[0].n);
    await recoverRummyRestarts(181002);
    assert.equal(Number((await db.execute({
      sql: 'SELECT COUNT(*) AS n FROM myanmar_rummy_rounds WHERE room_id=?', args: [roomId],
    })).rows[0].n), roundsBeforeRestart);
    assert.equal((await db.execute({
      sql: 'SELECT COUNT(*) AS n FROM myanmar_rummy_restarts WHERE previous_round_id=?', args: [disconnectRound.roundId],
    })).rows[0].n, 0);
    // The absent player can be the one holding the extra drawn card. Its lone value still counts,
    // and every opponent receives the agreed game fee exactly once.
    await db.execute('UPDATE game_point_wallets SET balance=100');
    const ownDisconnect = await start();
    assert.notEqual(ownDisconnect.roundId, disconnectRound.roundId);
    const fourteen = structuredClone(declareState);
    fourteen.revision = 1;
    await withTransaction((tx) => writeRummyRound(tx, ownDisconnect.roundId, 0, fourteen));
    for (const userId of [Number(user2.id), Number(user3.id)]) await db.execute({
      sql: 'UPDATE myanmar_rummy_presence SET last_seen_ms=? WHERE round_id=? AND user_id=?', args: [180999, ownDisconnect.roundId, userId] });
    await recoverRummyDisconnects(181000);
    const ownResult = (await readRummyRound(db, ownDisconnect.roundId)).state;
    assert.equal(ownResult.phase, 'settled');
    assert.equal(ownResult.settlement.offenderId, actor.id);
    assert.equal(ownResult.hands[actor.id].length, 14);
    assert.equal(ownResult.settlement.loneUnits.find((row) => row.userId === actor.id).units, 3);
    assert.deepEqual(ownResult.settlement.gameFeeTransfers.map(({ from, to, points }) => ({ from, to, points })), [
      { from: actor.id, to: Number(user2.id), points: 10 }, { from: actor.id, to: Number(user3.id), points: 10 },
    ]);
    await recoverRummyRestarts(181003);
    assert.equal((await db.execute({
      sql: 'SELECT COUNT(*) AS n FROM myanmar_rummy_restarts WHERE previous_round_id=?', args: [ownDisconnect.roundId],
    })).rows[0].n, 0);
    // An already active production round has no indicator metadata. It must still settle under
    // the original rules and conserve all 108 cards after the server upgrade.
    await db.execute('UPDATE game_point_wallets SET balance=100');
    const legacyRound = await start();
    assert.equal(legacyRound.state.phase, 'turn_draw');
    const legacy = structuredClone(legacyRound.state);
    legacy.stock.push(legacy.lowerIndicator);
    delete legacy.upperIndicator;
    delete legacy.lowerIndicator;
    legacy.revision = 1;
    await withTransaction((tx) => writeRummyRound(tx, legacyRound.roundId, 0, legacy));
    const legacyDraw = await withTransaction((tx) => applyRummyAction(tx, { roundId: legacyRound.roundId, userId: actor.id,
      action: { type: 'draw', source: 'stock' }, revision: 1, now: 1001 }));
    assert.equal(legacyDraw.view.indicators, null);
    const legacyCards = legacyDraw.view.myHand.map((card) => card.id);
    const legacyShow = await withTransaction((tx) => applyRummyAction(tx, { roundId: legacyRound.roundId, userId: actor.id,
      action: { type: 'declare', discardId: legacyCards[0], groups: [legacyCards.slice(1)] }, revision: 2, now: 1002 }));
    assert.equal(legacyShow.settlement.kind, 'wrong_show');
  } finally {
    db.close();
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows file handles */ }
  }
});
