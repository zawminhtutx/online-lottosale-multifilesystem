import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const directory = mkdtempSync(join(tmpdir(), 'rummy-auto-win-'));
process.env.TURSO_DATABASE_URL = pathToFileURL(join(directory, 'test.db')).href;
delete process.env.TURSO_AUTH_TOKEN;
const { db, withTransaction } = await import('../src/db.js');
const { createRummyDeck } = await import('../src/games/myanmar-rummy/cards.js');
const { newRummyRound } = await import('../src/games/myanmar-rummy/engine.js');
const { insertRummyRound, readRummyRound } = await import('../src/games/myanmar-rummy/store.js');
const { applyRummyAction, settleMissedRummyWin } = await import('../src/games/myanmar-rummy/actions.js');
const { findCompleteRummyHand } = await import('../src/games/myanmar-rummy/melds.js');
const { startRummyRoundWithHolds } = await import('../src/games/myanmar-rummy/start-round.js');

test('drawing a winning card settles once and stops further turns', async () => {
  try {
    for (const file of ['db/schema.sql', 'db/seed.sql', 'db/migrations/030_shan_rooms.sql',
      'db/migrations/031_shan_game_state.sql', 'db/migrations/032_shan_house_wallet.sql', 'db/migrations/045_myanmar_rummy.sql']) {
      await db.executeMultiple(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'));
    }
    await db.execute('CREATE TABLE game_point_wallets (user_id INTEGER PRIMARY KEY, balance INTEGER NOT NULL DEFAULT 0, updated_at TEXT)');
    await db.execute('CREATE TABLE game_point_transactions (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, delta INTEGER NOT NULL, balance_after INTEGER NOT NULL, type TEXT NOT NULL, request_id TEXT, note TEXT, UNIQUE(user_id,request_id))');
    for (const key of ['game_points_enabled', 'myanmar_rummy_money_ready']) {
      await db.execute({ sql: "INSERT INTO settings(key,value) VALUES (?, '1') ON CONFLICT(key) DO UPDATE SET value='1'", args: [key] });
    }
    const players = [];
    for (let i = 0; i < 3; i++) {
      const row = (await db.execute({ sql: "INSERT INTO users(username,password_hash,role,name) VALUES (?, '!', 'user', ?) RETURNING id", args: [`autowin-${i}`, 'Player'] })).rows[0];
      players.push(Number(row.id));
      await db.execute({ sql: 'INSERT INTO game_point_wallets(user_id,balance) VALUES (?, 100)', args: [Number(row.id)] });
    }
    const room = (await db.execute({ sql: "INSERT INTO myanmar_rummy_rooms(name,kind,seats,owner_id,settings_json) VALUES ('test','private',3,?, '{}') RETURNING id", args: [players[0]] })).rows[0];
    const rules = { requirePure: true, allowAllJokers: false, maxJokersPerMeld: 2, allowDiscardDrawn: true,
      gameFee: 0, loneRate: 0, loneCards: { faces: [], includeJokers: false } };
    const state = newRummyRound({ players, rules });
    const deck = createRummyDeck();
    const id = (suit, rank) => `d0:${suit}:${rank}`;
    // The reported hand: 8♥9♥10♥, 6♥6♦6♠6♠, 10♣10♦10♣, Joker J♥ J♠.
    const winner = [id('hearts','8'), id('hearts','9'), id('hearts','10'),
      id('hearts','6'), id('diamonds','6'), id('spades','6'), 'd1:spades:6',
      id('clubs','10'), id('diamonds','10'), 'd1:clubs:10', 'joker:0', id('hearts','J'), id('spades','J')];
    const drawn = winner[12];
    const extra = id('diamonds', 'K');
    const byId = new Map(deck.map(card => [card.id, card]));
    state.hands[players[0]] = [...winner.slice(0, 12), extra].map(id => byId.get(id));
    const remaining = deck.filter(card => !winner.includes(card.id) && card.id !== extra);
    state.hands[players[1]] = remaining.splice(0, 13); state.hands[players[2]] = remaining.splice(0, 13);
    state.discard = [remaining.shift()]; state.upperIndicator = state.discard[0];
    state.lowerIndicator = remaining.shift(); state.discardOwners = [null];
    state.stock = [...remaining, byId.get(drawn)];
    const round = await insertRummyRound(db, Number(room.id), state);
    for (const player of players) await db.execute({ sql: 'INSERT INTO myanmar_rummy_reservations(round_id,user_id,points) VALUES (?,?,0)', args: [Number(round.id), player] });
    const result = await withTransaction(tx => applyRummyAction(tx, { roundId: Number(round.id), userId: players[0], revision: 0, action: { type: 'draw', source: 'stock' } }));
    assert.equal(result.settlement.kind, 'normal_win');
    assert.equal(result.drawnCard.id, drawn);
    assert.equal(result.settlement.winnerId, players[0]);
    const settled = await readRummyRound(db, Number(round.id));
    assert.equal(settled.state.phase, 'settled');
    await assert.rejects(withTransaction(tx => applyRummyAction(tx, { roundId: Number(round.id), userId: players[1], revision: settled.state.revision, action: { type: 'draw', source: 'stock' } })));
    await db.execute({ sql: 'UPDATE myanmar_rummy_rooms SET settings_json=? WHERE id=?', args: [JSON.stringify({ ...rules }), Number(room.id)] });
    for (const player of players) await db.execute({ sql: 'INSERT INTO myanmar_rummy_members(room_id,user_id) VALUES (?,?)', args: [Number(room.id), player] });
    const rest = deck.filter(card => !winner.includes(card.id));
    const arrangedDeck = [];
    for (const cardId of winner) arrangedDeck.push(byId.get(cardId), rest.shift(), rest.shift());
    arrangedDeck.push(...rest);
    const policy = { maxGameFee: 100, maxLoneRate: 10, loneCards: { allowedFaces: [], allowJokers: false } };
    const initial = await withTransaction(tx => startRummyRoundWithHolds(tx, { roomId: Number(room.id), userId: players[0], adminPolicy: policy, deck: arrangedDeck }));
    assert.equal(initial.state.phase, 'settled');
    assert.equal(initial.state.settlement.winnerId, players[0]);
    assert.equal(initial.state.muck.length, 0);
    // A previously started game already holding the pictured 13 wins before another draw.
    const legacy = structuredClone(state);
    legacy.hands[players[0]] = winner.map(id => byId.get(id));
    legacy.stock = [...legacy.stock.filter(card => card.id !== drawn), byId.get(extra)];
    const legacyRound = await insertRummyRound(db, Number(room.id), legacy);
    for (const player of players) await db.execute({ sql: 'INSERT INTO myanmar_rummy_reservations(round_id,user_id,points) VALUES (?,?,0)', args: [Number(legacyRound.id), player] });
    const recovered = await withTransaction(tx => applyRummyAction(tx, { roundId: Number(legacyRound.id), userId: players[0], revision: 0, action: { type: 'draw', source: 'stock' } }));
    assert.equal(recovered.view.phase, 'settled');
    assert.equal(recovered.settlement.winnerId, players[0]);
    assert.equal(recovered.drawnCard, undefined);
    assert.equal(recovered.view.stockCount, legacy.stock.length);
    // Recovery settles a uniquely complete hand even when its owner is not the current player.
    const missed = structuredClone(legacy);
    missed.turnUserId = players[1];
    for (const player of players.slice(1)) {
      for (let i = 0; i < 13 && findCompleteRummyHand(missed.hands[player].map(card => card.id), rules).status === 'found'; i++) {
        [missed.hands[player][i], missed.stock[i]] = [missed.stock[i], missed.hands[player][i]];
      }
      assert.equal(findCompleteRummyHand(missed.hands[player].map(card => card.id), rules).status, 'not_found');
    }
    const missedRound = await insertRummyRound(db, Number(room.id), missed);
    for (const player of players) await db.execute({ sql: 'INSERT INTO myanmar_rummy_reservations(round_id,user_id,points) VALUES (?,?,0)', args: [Number(missedRound.id), player] });
    const missedResult = await withTransaction(tx => settleMissedRummyWin(tx, Number(missedRound.id)));
    assert.equal(missedResult.settlement.winnerId, players[0]);
    assert.equal((await readRummyRound(db, Number(missedRound.id))).state.phase, 'settled');
    assert.equal(await withTransaction(tx => settleMissedRummyWin(tx, Number(missedRound.id))), null);
  } finally { db.close(); }
});
