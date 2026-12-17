import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'rummy-settle-proof-'));
process.env.TURSO_DATABASE_URL = pathToFileURL(join(dir, 'test.db')).href;
delete process.env.TURSO_AUTH_TOKEN;
process.env.JWT_SECRET = 'isolated-rummy-settle-proof';

const { createRummyDeck } = await import('../src/games/myanmar-rummy/cards.js');
const { newRummyRound } = await import('../src/games/myanmar-rummy/engine.js');
const { noWinnerFee } = await import('../src/games/myanmar-rummy/compensation.js');
const { DEFAULT_LONE_CARDS } = await import('../src/games/myanmar-rummy/lone-cards.js');
const { previewWinnerSettlement, previewWrongShowSettlement } = await import('../src/games/myanmar-rummy/settlement-preview.js');
const { estimateRummyReserve, reserveCoversSettlement } = await import('../src/games/myanmar-rummy/wallet.js');
const { db, withTransaction } = await import('../src/db.js');
const { insertRummyRound, readRummyRound, writeRummyRound } = await import('../src/games/myanmar-rummy/store.js');
const { applyRummyAction } = await import('../src/games/myanmar-rummy/actions.js');

function adversarialUnits(playerCount, maxUnits, offenderIndex = 0) {
  return Array.from({ length: playerCount }, (_, i) => ({
    userId: i + 1,
    units: i === offenderIndex ? 0 : maxUnits,
  }));
}

function loserUnits(playerCount, maxUnits, loserIndex = 1) {
  return Array.from({ length: playerCount }, (_, i) => ({
    userId: i + 1,
    units: i === loserIndex ? 0 : maxUnits,
  }));
}

test('worst-case reserve covers wrong-show, abandonment, normal-win, and WIN WIN debits', () => {
  const selections = [
    DEFAULT_LONE_CARDS,
    { faces: [{ rank: '7', suit: 'diamonds' }], includeJokers: true },
    { faces: [{ rank: '7', suit: 'diamonds' }, { rank: 'A', suit: 'spades' }, { rank: 'K', suit: 'hearts' }], includeJokers: true },
    { faces: [], includeJokers: true },
    { faces: [{ rank: '2', suit: 'clubs' }], includeJokers: false },
  ];
  for (const playerCount of [3, 4, 5, 6]) {
    for (const gameFee of [0, 1, 10, 100]) {
      for (const loneRate of [0, 1, 5]) {
        for (const loneCards of selections) {
          const { reserve, maxLoneUnits } = estimateRummyReserve({ playerCount, gameFee, loneRate, loneCards });
          const fee = noWinnerFee(gameFee).fee;

          const wrongPlayers = adversarialUnits(playerCount, maxLoneUnits);
          const wrong = previewWrongShowSettlement({
            offenderId: 1, players: wrongPlayers, gameFee, loneRate,
          });
          assert.equal(reserveCoversSettlement({ reserve, balances: wrong.balances, feePerPlayer: fee }), true,
            `wrong_show N=${playerCount} fee=${gameFee} rate=${loneRate}`);

          assert.equal(reserveCoversSettlement({ reserve, balances: wrong.balances, feePerPlayer: fee }), true);

          const winPlayers = loserUnits(playerCount, maxLoneUnits);
          const win = previewWinnerSettlement({
            players: winPlayers, winnerId: 1, gameFee, loneRate, hadWrongShow: false,
          });
          assert.equal(reserveCoversSettlement({ reserve, balances: win.balances, feePerPlayer: 0 }), true,
            `normal_win N=${playerCount} fee=${gameFee} rate=${loneRate}`);

          const noWinner = {
            balances: Array.from({ length: playerCount }, (_, i) => ({ userId: i + 1, delta: 0 })),
          };
          assert.equal(reserveCoversSettlement({ reserve, balances: noWinner.balances, feePerPlayer: fee }), true);
        }
      }
    }
  }
});

test('valid declare settles normal_win with game fees, zero house fee, and hold release', async () => {
  try {
    for (const path of ['db/schema.sql', 'db/seed.sql', 'db/migrations/030_shan_rooms.sql',
      'db/migrations/031_shan_game_state.sql', 'db/migrations/032_shan_house_wallet.sql',
      'db/migrations/045_myanmar_rummy.sql']) {
      await db.executeMultiple(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
    }
    await db.execute('CREATE TABLE game_point_wallets (user_id INTEGER PRIMARY KEY, balance INTEGER NOT NULL, updated_at TEXT)');
    await db.execute(`CREATE TABLE game_point_transactions (
      id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, delta INTEGER NOT NULL, balance_after INTEGER NOT NULL,
      type TEXT NOT NULL, request_id TEXT, note TEXT, UNIQUE(user_id, request_id))`);
    for (const key of ['game_points_enabled', 'myanmar_rummy_money_ready', 'shan_house_ledger_enabled']) {
      await db.execute({ sql: "INSERT INTO settings(key,value) VALUES (?, '1') ON CONFLICT(key) DO UPDATE SET value='1'", args: [key] });
    }

    const players = [];
    for (let i = 0; i < 3; i++) {
      const row = (await db.execute({
        sql: "INSERT INTO users(username,password_hash,role,name) VALUES (?, 'x', 'user', ?) RETURNING id",
        args: [`settle-proof-${i}`, `P${i}`],
      })).rows[0];
      players.push(Number(row.id));
      await db.execute({ sql: 'INSERT INTO game_point_wallets(user_id,balance) VALUES (?, 200)', args: [Number(row.id)] });
    }
    const [winnerId, loserA, loserB] = players;
    const room = (await db.execute({
      sql: "INSERT INTO myanmar_rummy_rooms(owner_id,kind,name,seats,settings_json) VALUES (?, 'private', 'proof', 3, '{}') RETURNING id",
      args: [winnerId],
    })).rows[0];

    const gameFee = 10;
    const loneRate = 1;
    const loneCards = { faces: [{ rank: '7', suit: 'diamonds' }, { rank: 'A', suit: 'spades' }], includeJokers: true };
    const { reserve } = estimateRummyReserve({ playerCount: 3, gameFee, loneRate, loneCards });
    const rules = {
      requirePure: true, allowAllJokers: false, maxJokersPerMeld: 2, allowDiscardDrawn: true,
      specialDiscardVersion: 1, gameFee, loneRate, loneCards,
    };
    const state = newRummyRound({ players, rules, deck: createRummyDeck() });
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
    state.hands = {
      [winnerId]: owned.map((key) => byId.get(key)),
      [loserA]: pool.splice(0, 13),
      [loserB]: pool.splice(0, 13),
    };
    state.discard = [pool.shift()];
    state.upperIndicator = state.discard[0];
    state.lowerIndicator = byId.get(lowerId);
    state.stock = pool;
    state.muck = [];
    const initial = structuredClone(state);
    initial.phase = 'turn_draw';
    initial.turnUserId = winnerId;
    initial.revision = 0;

    const round = await insertRummyRound(db, Number(room.id), initial);
    const ready = structuredClone(state);
    ready.phase = 'turn_discard';
    ready.turnUserId = winnerId;
    ready.revision = 1;
    await withTransaction((tx) => writeRummyRound(tx, Number(round.id), 0, ready));
    for (const userId of players) {
      await db.execute({
        sql: 'INSERT INTO myanmar_rummy_reservations(round_id,user_id,points) VALUES (?,?,?)',
        args: [Number(round.id), userId, reserve],
      });
      await db.execute({
        sql: 'UPDATE game_point_wallets SET balance = balance - ? WHERE user_id = ?',
        args: [reserve, userId],
      });
    }
    const houseBefore = Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id=1')).rows[0]?.balance ?? 0);
    const before = Object.fromEntries((await db.execute('SELECT user_id, balance FROM game_point_wallets')).rows
      .map((row) => [Number(row.user_id), Number(row.balance)]));

    const declared = await withTransaction((tx) => applyRummyAction(tx, {
      roundId: Number(round.id), userId: winnerId, revision: 1, now: 1000,
      action: { type: 'declare', discardId, groups },
    }));
    assert.equal(declared.settlement.kind, 'normal_win');
    assert.equal(declared.settlement.winnerId, winnerId);
    assert.equal(declared.settlement.feePerPlayer, 0);
    assert.equal(declared.settlement.gameFeeTransfers.length, 2);
    assert.deepEqual(
      declared.settlement.gameFeeTransfers.map(({ from, to, points }) => ({ from, to, points })).sort((a, b) => a.from - b.from),
      [{ from: loserA, to: winnerId, points: gameFee }, { from: loserB, to: winnerId, points: gameFee }]
        .sort((a, b) => a.from - b.from),
    );
    assert.equal(declared.settlement.balances.reduce((sum, row) => sum + row.delta, 0), 0);
    assert.equal(reserveCoversSettlement({
      reserve, balances: declared.settlement.balances, feePerPlayer: declared.settlement.feePerPlayer,
    }), true);

    const settled = await readRummyRound(db, Number(round.id));
    assert.equal(settled.state.phase, 'settled');
    const after = Object.fromEntries((await db.execute('SELECT user_id, balance FROM game_point_wallets')).rows
      .map((row) => [Number(row.user_id), Number(row.balance)]));
    for (const userId of players) {
      const delta = declared.settlement.balances.find((row) => row.userId === userId).delta;
      const fee = declared.settlement.feesByUser[userId] ?? 0;
      assert.equal(after[userId], before[userId] + reserve + delta - fee);
    }
    const fees = Object.values(declared.settlement.feesByUser).reduce((sum, fee) => sum + fee, 0);
    assert.equal(Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id=1')).rows[0].balance), houseBefore + fees);
    assert.equal((await db.execute('SELECT SUM(balance) AS total FROM game_point_wallets')).rows[0].total, 600 - fees);
  } finally {
    db.close();
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows file handles */ }
  }
});
