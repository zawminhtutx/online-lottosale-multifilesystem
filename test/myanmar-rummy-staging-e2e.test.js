import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { applyLateUserColumns } from './helpers/late-user-columns.js';

const dir = mkdtempSync(join(tmpdir(), 'rummy-staging-e2e-'));
process.env.TURSO_DATABASE_URL = pathToFileURL(join(dir, 'test.db')).href;
delete process.env.TURSO_AUTH_TOKEN;
process.env.JWT_SECRET = 'isolated-rummy-staging-e2e';

const { db, withTransaction } = await import('../src/db.js');
const { app } = await import('../src/app.js');
const { signToken } = await import('../src/auth.js');
const { createRummyDeck } = await import('../src/games/myanmar-rummy/cards.js');
const { readRummyRound, writeRummyRound } = await import('../src/games/myanmar-rummy/store.js');
const { estimateRummyReserve, reserveCoversSettlement } = await import('../src/games/myanmar-rummy/wallet.js');
const { recoverRummyDisconnects, recoverRummyRestarts } = await import('../src/games/myanmar-rummy/recovery.js');

const GAME_FEE = 10;
const LONE_RATE = 1;
const LONE_CARDS = {
  faces: [{ rank: '7', suit: 'diamonds' }, { rank: 'A', suit: 'spades' }],
  includeJokers: true,
};
const ROOM_SETTINGS = {
  gameFee: GAME_FEE,
  loneRate: LONE_RATE,
  loneCards: LONE_CARDS,
  turnSeconds: 30,
  requirePure: true,
  allowAllJokers: true,
  maxJokersPerMeld: 4,
  allowDiscardDrawn: true,
};

async function walletMap() {
  const rows = (await db.execute('SELECT user_id, balance FROM game_point_wallets')).rows;
  return Object.fromEntries(rows.map((row) => [Number(row.user_id), Number(row.balance)]));
}

async function houseBalance() {
  return Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id=1')).rows[0]?.balance ?? 0);
}

function winningSetup(state, winnerId, losers) {
  const id = (suit, rank) => `d0:${suit}:${rank}`;
  const groups = [
    [id('clubs', '3'), id('clubs', '4'), id('clubs', '5')],
    [id('diamonds', '8'), id('hearts', '8'), id('spades', '8')],
    [id('hearts', '9'), id('hearts', '10'), id('hearts', 'J')],
    [id('spades', '4'), id('spades', '5'), 'joker:0', id('spades', '7')],
  ];
  const discardId = id('diamonds', 'K');
  const owned = [...groups.flat(), discardId];
  const deck = createRummyDeck();
  const byId = new Map(deck.map((card) => [card.id, card]));
  const lowerId = id('clubs', '2');
  const pool = deck.filter((card) => !owned.includes(card.id) && card.id !== lowerId);
  const next = structuredClone(state);
  next.hands = {
    [winnerId]: owned.map((key) => byId.get(key)),
    [losers[0]]: pool.splice(0, 13),
    [losers[1]]: pool.splice(0, 13),
  };
  next.discard = [pool.shift()];
  next.upperIndicator = next.discard[0];
  next.lowerIndicator = byId.get(lowerId);
  next.stock = pool;
  next.muck = [];
  next.phase = 'turn_discard';
  next.turnUserId = winnerId;
  next.revision = state.revision + 1;
  return { state: next, discardId, groups };
}

test('staging e2e: hold → normal win / wrong show / WIN WIN / abandon → wallet conservation', async () => {
  let server;
  try {
    for (const file of ['db/schema.sql', 'db/seed.sql', 'db/migrations/030_shan_rooms.sql',
      'db/migrations/031_shan_game_state.sql', 'db/migrations/032_shan_house_wallet.sql',
      'db/migrations/034_game_points.sql', 'db/migrations/045_myanmar_rummy.sql']) {
      await db.executeMultiple(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'));
    }
    await applyLateUserColumns(db);
    await db.execute('ALTER TABLE users ADD COLUMN dealer INTEGER NOT NULL DEFAULT 0');
    await db.execute("INSERT OR REPLACE INTO settings(key,value) VALUES ('game_points_enabled','1')");
    await db.execute("INSERT OR REPLACE INTO settings(key,value) VALUES ('shan_house_ledger_enabled','1')");
    await db.execute("INSERT OR REPLACE INTO settings(key,value) VALUES ('myanmar_rummy_money_ready','1')");

    const users = [];
    for (let i = 0; i < 4; i++) {
      const role = i === 0 ? 'admin' : 'user';
      const row = (await db.execute({
        sql: 'INSERT INTO users(username,password_hash,role,name) VALUES (?,\'x\',?,?) RETURNING id,role',
        args: [`e2e${i}`, role, `E2E${i}`],
      })).rows[0];
      users.push({ id: Number(row.id), token: signToken(row), role });
      if (i) await db.execute({ sql: 'INSERT INTO game_point_wallets(user_id,balance) VALUES (?,500)', args: [row.id] });
    }
    const [admin, a, b, c] = users;
    const { reserve } = estimateRummyReserve({
      playerCount: 3, gameFee: GAME_FEE, loneRate: LONE_RATE, loneCards: LONE_CARDS,
    });

    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
    const base = `http://127.0.0.1:${server.address().port}/api/myanmar-rummy`;
    const api = async (user, path, method = 'GET', body) => {
      const response = await fetch(base + path, {
        method,
        headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    };

    // Enable game + ceilings.
    const settings = (await api(admin, '/settings')).body;
    settings.enabled = true;
    settings.policy.maxGameFee = 100;
    settings.policy.maxLoneRate = 10;
    assert.equal((await api(admin, '/settings', 'PUT', settings)).status, 200);

    await db.execute("INSERT OR REPLACE INTO settings(key,value) VALUES ('rummy_room_hour_price','0')");
    const created = await api(a, '/rooms', 'POST', {
      name: 'staging-e2e', seats: 3, settings: ROOM_SETTINGS, rent_hours: 1, rent_price: 0,
    });
    assert.equal(created.status, 201);
    const roomId = created.body.id;
    assert.equal(created.body.settings.requirePure, true);
    assert.equal(created.body.settings.allowAllJokers, true);
    assert.equal(created.body.settings.maxJokersPerMeld, 4);
    assert.equal(created.body.settings.allowDiscardDrawn, true);

    assert.equal((await api(b, `/rooms/${roomId}/join`, 'POST', {})).status, 200);
    assert.equal((await api(c, `/rooms/${roomId}/join`, 'POST', {})).status, 200);

    const totalBefore = 500 * 3;
    assert.equal((await db.execute('SELECT SUM(balance) AS total FROM game_point_wallets')).rows[0].total, totalBefore);

    // --- Path 1: start holds + valid declare (normal_win) ---
    const started = await api(a, `/rooms/${roomId}/start`, 'POST', {});
    assert.equal(started.status, 201);
    assert.equal(started.body.myHand.length, 13);
    const walletsAfterHold = await walletMap();
    for (const user of [a, b, c]) assert.equal(walletsAfterHold[user.id], 500 - reserve);
    assert.equal(await houseBalance(), 0);

    const round1 = started.body.id;
    const live1 = await readRummyRound(db, round1);
    const winSetup = winningSetup(live1.state, a.id, [b.id, c.id]);
    await withTransaction((tx) => writeRummyRound(tx, round1, live1.state.revision, winSetup.state));
    const declared = await api(a, `/rounds/${round1}/actions`, 'POST', {
      revision: winSetup.state.revision,
      action: { type: 'declare', discardId: winSetup.discardId, groups: winSetup.groups },
    });
    assert.equal(declared.status, 200);
    assert.equal(declared.body.settlement.kind, 'normal_win');
    assert.equal(declared.body.settlement.winnerId, a.id);
    assert.equal(declared.body.settlement.feePerPlayer, 0);
    assert.equal(declared.body.settlement.gameFeeTransfers.length, 2);
    assert.equal(declared.body.settlement.balances.reduce((sum, row) => sum + row.delta, 0), 0);
    assert.equal(reserveCoversSettlement({
      reserve,
      balances: declared.body.settlement.balances,
      feePerPlayer: 0,
    }), true);

    const afterWin = await walletMap();
    for (const user of [a, b, c]) {
      const delta = declared.body.settlement.balances.find((row) => row.userId === user.id).delta;
      assert.equal(afterWin[user.id], 500 - reserve + reserve + delta);
    }
    assert.equal((await db.execute('SELECT SUM(balance) AS total FROM game_point_wallets')).rows[0].total, totalBefore);
    assert.equal(await houseBalance(), 0);

    // Manual start after normal win (no auto-restart).
    await db.execute('UPDATE game_point_wallets SET balance=500');
    const started2 = await api(a, `/rooms/${roomId}/start`, 'POST', {});
    assert.equal(started2.status, 201);
    assert.notEqual(started2.body.id, round1);

    // --- Path 2: wrong_show → house fee + auto-restart ---
    const round2 = started2.body.id;
    const draw2 = await api(a, `/rounds/${round2}/actions`, 'POST', {
      revision: 0, action: { type: 'draw', source: 'stock' },
    });
    assert.equal(draw2.status, 200);
    const ids2 = draw2.body.view.myHand.map((card) => card.id);
    const houseBeforeWrong = await houseBalance();
    const walletsBeforeWrong = await walletMap();
    const wrong = await api(a, `/rounds/${round2}/actions`, 'POST', {
      revision: 1,
      action: { type: 'declare', discardId: ids2[0], groups: [ids2.slice(1)] },
    });
    assert.equal(wrong.status, 200);
    assert.equal(wrong.body.settlement.kind, 'wrong_show');
    assert.equal(wrong.body.settlement.feePerPlayer, 1);
    assert.equal(reserveCoversSettlement({
      reserve,
      balances: wrong.body.settlement.balances,
      feePerPlayer: wrong.body.settlement.feePerPlayer,
    }), true);
    assert.equal(await houseBalance(), houseBeforeWrong + 3);

    const tableAfterWrong = await api(b, `/rooms/${roomId}/table`);
    assert.equal(tableAfterWrong.status, 200);
    assert.notEqual(tableAfterWrong.body.game.id, round2);
    assert.equal(tableAfterWrong.body.lastResult.kind, 'wrong_show');
    assert.equal(tableAfterWrong.body.game.myHand.length, 13);

    // Player wallets after wrong show: hold released + deltas - fee, then new round holds again.
    const walletsAfterWrongRestart = await walletMap();
    for (const user of [a, b, c]) {
      const delta = wrong.body.settlement.balances.find((row) => row.userId === user.id).delta;
      const expected = walletsBeforeWrong[user.id] + reserve + delta - 1 - reserve;
      assert.equal(walletsAfterWrongRestart[user.id], expected);
    }

    // --- Path 3: WIN WIN (stock exhausted) ---
    const round3 = tableAfterWrong.body.game.id;
    const live3 = await readRummyRound(db, round3);
    const winWinState = structuredClone(live3.state);
    winWinState.discard.push(...winWinState.stock.splice(0, winWinState.stock.length - 1));
    winWinState.revision = live3.state.revision + 1;
    await withTransaction((tx) => writeRummyRound(tx, round3, live3.state.revision, winWinState));
    const lastActor = winWinState.turnUserId;
    const lastPlayer = [a, b, c].find((user) => user.id === lastActor);
    const lastDraw = await api(lastPlayer, `/rounds/${round3}/actions`, 'POST', {
      revision: winWinState.revision, action: { type: 'draw', source: 'stock' },
    });
    assert.equal(lastDraw.status, 200);
    assert.equal(lastDraw.body.view.phase, 'turn_discard');
    const houseBeforeWinWin = await houseBalance();
    const totalBeforeWinWin = Number((await db.execute('SELECT SUM(balance) AS total FROM game_point_wallets')).rows[0].total);
    const winWin = await api(lastPlayer, `/rounds/${round3}/actions`, 'POST', {
      revision: lastDraw.body.view.revision,
      action: { type: 'discard', cardId: lastDraw.body.view.myHand[0].id },
    });
    assert.equal(winWin.status, 200);
    assert.equal(winWin.body.settlement.kind, 'no_winner');
    assert.equal(winWin.body.settlement.feePerPlayer, 1);
    assert.deepEqual(winWin.body.settlement.gameFeeTransfers, []);
    assert.deepEqual(winWin.body.settlement.loneTransfers, []);
    assert.equal(await houseBalance(), houseBeforeWinWin + 3);
    // Holds were already deducted; settle credits reserved-fee each, and house keeps the 3 fees.
    assert.equal(
      Number((await db.execute('SELECT SUM(balance) AS total FROM game_point_wallets')).rows[0].total),
      totalBeforeWinWin + 3 * (reserve - 1),
    );

    // --- Path 4: abandon → settle, no auto-restart, manual start ---
    await db.execute('UPDATE game_point_wallets SET balance=500');
    const started4 = await api(a, `/rooms/${roomId}/start`, 'POST', {});
    assert.equal(started4.status, 201);
    const round4 = started4.body.id;
    assert.equal((await api(a, `/rounds/${round4}/actions`, 'POST', {
      revision: 0, action: { type: 'draw', source: 'stock' },
    })).status, 200);

    const now = Date.now();
    for (const user of [a, c]) {
      await db.execute({
        sql: 'UPDATE myanmar_rummy_presence SET last_seen_ms=? WHERE round_id=? AND user_id=?',
        args: [now, round4, user.id],
      });
    }
    await db.execute({
      sql: 'UPDATE myanmar_rummy_presence SET last_seen_ms=? WHERE round_id=? AND user_id=?',
      args: [now - 181000, round4, b.id],
    });
    const houseBeforeAbandon = await houseBalance();
    await recoverRummyDisconnects(now);
    const abandoned = (await readRummyRound(db, round4)).state;
    assert.equal(abandoned.phase, 'settled');
    assert.equal(abandoned.settlement.kind, 'abandonment');
    assert.equal(abandoned.settlement.offenderId, b.id);
    assert.equal(abandoned.settlement.feePerPlayer, 1);
    assert.equal(await houseBalance(), houseBeforeAbandon + 3);

    const roundsBefore = Number((await db.execute({
      sql: 'SELECT COUNT(*) AS n FROM myanmar_rummy_rounds WHERE room_id=?', args: [roomId],
    })).rows[0].n);
    await recoverRummyRestarts(now + 1);
    assert.equal(Number((await db.execute({
      sql: 'SELECT COUNT(*) AS n FROM myanmar_rummy_rounds WHERE room_id=?', args: [roomId],
    })).rows[0].n), roundsBefore);
    assert.equal((await db.execute({
      sql: 'SELECT COUNT(*) AS n FROM myanmar_rummy_restarts WHERE previous_round_id=?', args: [round4],
    })).rows[0].n, 0);

    await db.execute('UPDATE game_point_wallets SET balance=500');
    const manual = await api(a, `/rooms/${roomId}/start`, 'POST', {});
    assert.equal(manual.status, 201);
    assert.notEqual(manual.body.id, round4);
    assert.equal(manual.body.phase, 'turn_draw');
    assert.equal(manual.body.myHand.length, 13);
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    db.close();
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows handles */ }
  }
});
