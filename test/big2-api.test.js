import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { applyLateUserColumns } from './helpers/late-user-columns.js';

const directory = mkdtempSync(join(tmpdir(), 'big2-api-'));
process.env.TURSO_DATABASE_URL = pathToFileURL(join(directory, 'big2.db')).href;
delete process.env.TURSO_AUTH_TOKEN;
delete process.env.SHAN_LOCAL_GAME;
process.env.JWT_SECRET = 'isolated-big2-api-test-secret';
const { db } = await import('../src/db.js');
const { app } = await import('../src/app.js');
const { signToken } = await import('../src/auth.js');

let server, base, admin, tokens = {}, ids = {};

before(async () => {
  // The game point wallet and the house ledger come from the ရှမ်းကိုးမီး migrations; Big 2 shares
  // the wallet the player buys points into and the ledger the house's cut is recorded in.
  for (const file of ['db/schema.sql', 'db/seed.sql', 'db/migrations/030_shan_rooms.sql',
    'db/migrations/031_shan_game_state.sql', 'db/migrations/032_shan_house_wallet.sql',
    'db/migrations/033_shan_presence.sql', 'db/migrations/034_game_points.sql',
    'db/migrations/035_shan_minimum_points.sql', 'db/migrations/042_big2.sql']) {
    await db.executeMultiple(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'));
  }
  await applyLateUserColumns(db);
  await db.execute('ALTER TABLE users ADD COLUMN dealer INTEGER NOT NULL DEFAULT 0');
  // With the ledger on, the house's cut of a win is recorded rather than quietly dropped.
  await db.execute("INSERT OR REPLACE INTO settings(key, value) VALUES ('shan_house_ledger_enabled', '1')");
  for (const name of ['big2-one', 'big2-two', 'big2-three']) {
    const row = (await db.execute({ sql: "INSERT INTO users(username, password_hash, role, name, balance) VALUES (?, 'unused', 'user', ?, 0) RETURNING id, role", args: [name, name] })).rows[0];
    ids[name] = Number(row.id);
    tokens[name] = signToken(row);
    await db.execute({ sql: 'INSERT INTO game_point_wallets(user_id, balance) VALUES (?, 200000)', args: [Number(row.id)] });
  }
  const adminRow = (await db.execute("INSERT INTO users(username, password_hash, role, name) VALUES ('big2-admin', 'unused', 'admin', 'admin') RETURNING id, role")).rows[0];
  admin = signToken(adminRow);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
  try { rmSync(directory, { recursive: true, force: true }); } catch { /* Windows may hold the file */ }
});

test('room rent confirms price, charges the creator and one renewing member, and rejects stale renewals', async () => {
  await db.execute("INSERT OR REPLACE INTO settings(key,value) VALUES ('big2_settings','{\"enabled\":true}')");
  assert.equal((await request('PUT', '/api/private-room-rent/big2/terms', admin, { hour_price: 10 })).status, 200);
  const creator = tokens['big2-one'], payer = tokens['big2-two'];
  const before = await points('big2-one');
  const room = await request('POST', '/api/big2/rooms', creator, { per_card: 100, rent_hours: 2, rent_price: 10 });
  assert.equal(room.status, 201, JSON.stringify(room.body));
  assert.equal(await points('big2-one'), before - 20);
  const roomId = room.body.id;
  assert.equal((await request('POST', `/api/big2/rooms/${roomId}/join`, payer, {})).status, 200);
  const status = await request('GET', `/api/private-room-rent/big2/rooms/${roomId}`, payer);
  assert.equal(status.status, 200);
  const body = { hours: 1, expected_price: 10, expected_expiry: status.body.expires_at_ms };
  const payerBefore = await points('big2-two');
  assert.equal((await request('POST', `/api/private-room-rent/big2/rooms/${roomId}/renew`, payer, body)).status, 200);
  assert.equal((await request('POST', `/api/private-room-rent/big2/rooms/${roomId}/renew`, payer, body)).status, 400);
  assert.equal(await points('big2-two'), payerBefore - 10);
  assert.equal((await request('POST', '/api/big2/rooms', creator, { per_card: 100, rent_hours: 1, rent_price: 9 })).status, 400);
  await request('POST', `/api/big2/rooms/${roomId}/close`, creator, {});
  await db.execute("DELETE FROM settings WHERE key='big2_settings'");
  await db.execute("DELETE FROM settings WHERE key='big2_room_hour_price'");
});

test('admin closes a player Big 2 room and archives it without deleting game history', async () => {
  await db.execute("INSERT OR REPLACE INTO settings(key,value) VALUES ('big2_settings','{\"enabled\":true}')");
  const made = await request('POST', '/api/big2/rooms', tokens['big2-one'], { name: 'Private archive test', per_card: 100 });
  assert.equal(made.status, 201);
  const room = made.body.id;
  assert.equal((await request('DELETE', `/api/admin-game-rooms/big2/${room}`, admin)).status, 400);
  assert.equal((await request('POST', `/api/big2/rooms-admin/${room}/close`, tokens['big2-two'], {})).status, 403);
  assert.equal((await request('POST', `/api/big2/rooms-admin/${room}/close`, admin, {})).status, 200);
  const closed = await request('GET', '/api/admin-game-rooms/big2/closed', admin);
  assert.ok(closed.body.some(row => row.id === room && row.name === 'Private archive test'));
  assert.equal((await request('DELETE', `/api/admin-game-rooms/big2/${room}`, tokens['big2-one'])).status, 403);
  assert.equal((await request('DELETE', `/api/admin-game-rooms/big2/${room}`, admin)).status, 200);
  assert.equal((await request('GET', '/api/admin-game-rooms/big2/closed', admin)).body.some(row => row.id === room), false);
  assert.equal((await db.execute({ sql: 'SELECT status FROM big2_rooms WHERE id=?', args: [room] })).rows[0].status, 'closed');
  await db.execute("DELETE FROM settings WHERE key='big2_settings'");
});

async function request(method, path, token, body) {
  const response = await fetch(base + path, {
    method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: await response.json().catch(() => null) };
}

const points = async (name) =>
  Number((await db.execute({ sql: 'SELECT balance FROM game_point_wallets WHERE user_id = ?', args: [ids[name]] })).rows[0].balance);

test('the game is offered to players only once the admin switches it on', async () => {
  // Off by default: a player sees nothing of it, and the admin's half answers either way.
  assert.equal((await request('GET', '/api/big2/rooms', tokens['big2-one'])).status, 404);
  assert.equal((await request('GET', '/api/big2/settings', tokens['big2-one'])).status, 403);
  const settings = await request('GET', '/api/big2/settings', admin);
  assert.equal(settings.status, 200);
  assert.equal(settings.body.enabled, false);
  assert.equal(settings.body.per_card, 100);

  // The admin's own settings: a rate a card, an entry fee, ပတ်လှည့်ရှင်း and the house's cut.
  const saved = await request('PUT', '/api/big2/settings', admin, {
    enabled: true, per_card: 100, per_card_max: 500, base_stake: 0, base_stake_max: 5000,
    settle_all: true, fee_percent: 5, turn_seconds: 30,
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.settle_all, true);
  // Nonsense is refused rather than stored: a rate above its own ceiling, and an unknown setting.
  assert.equal((await request('PUT', '/api/big2/settings', admin, { per_card: 900 })).status, 400);
  assert.equal((await request('PUT', '/api/big2/settings', admin, { turn_seconds: 1 })).status, 400);
  assert.equal((await request('PUT', '/api/big2/settings', admin, { nonsense: 1 })).status, 400);
  assert.equal((await request('GET', '/api/big2/rooms', tokens['big2-one'])).status, 200);
});

test('a player opens a table, inside the limits the admin set', async () => {
  const terms = await request('GET', '/api/big2/features', tokens['big2-one']);
  assert.equal(terms.body.terms.per_card_max, 500);
  assert.equal(terms.body.terms.min_players, 2);
  // Over the ceiling, and a table played for nothing at all, are both refused.
  assert.equal((await request('POST', '/api/big2/rooms', tokens['big2-one'], { per_card: 600 })).status, 400);
  assert.equal((await request('POST', '/api/big2/rooms', tokens['big2-one'], { per_card: 0, base_stake: 0 })).status, 400);

  const room = await request('POST', '/api/big2/rooms', tokens['big2-one'], { name: 'ဘစ်ဂျူး ၁', seats: 2, per_card: 100 });
  assert.equal(room.status, 201, JSON.stringify(room.body));
  assert.equal(room.body.name, 'ဘစ်ဂျူး ၁');
  assert.equal(room.body.seats, 2);
  assert.equal(room.body.member_count, 1); // opening a table is how its owner sits down
  assert.equal(room.body.settle_all, true);

  // It is on the lobby for everybody, with a free seat, and anybody may walk in — a table of two to
  // four needs filling, so there are no invitations here.
  const lobby = (await request('GET', '/api/big2/rooms', tokens['big2-two'])).body;
  const seen = lobby.find((row) => row.id === room.body.id);
  assert.equal(seen.seats_left, 1);
  assert.equal(seen.joined, false);
  assert.equal((await request('POST', `/api/big2/rooms/${room.body.id}/join`, tokens['big2-two'])).status, 200);
  // And a full table turns the third player away.
  const full = await request('POST', `/api/big2/rooms/${room.body.id}/join`, tokens['big2-three']);
  assert.equal(full.status, 400);
  assert.match(full.body.error, /ပြည့်နေ/);
  ids.room = room.body.id;
});

test('a game is dealt face down, with the worst it can cost held out of every wallet', async () => {
  const roomId = ids.room;
  // Only the player who opened the table starts the game there.
  assert.equal((await request('POST', `/api/big2/rooms/${roomId}/start`, tokens['big2-two'])).status, 403);
  const before = { one: await points('big2-one'), two: await points('big2-two') };
  const started = await request('POST', `/api/big2/rooms/${roomId}/start`, tokens['big2-one']);
  assert.equal(started.status, 201, JSON.stringify(started.body));
  assert.equal(started.body.my_cards.length, 13);
  ids.game = started.body.id;

  // A whole hand never played, at 100 a card, four times over, against one opponent: 5,200 each,
  // held before a card is played so that nobody plays a hand they cannot pay for.
  const hold = 13 * 100 * 4;
  assert.equal(await points('big2-one'), before.one - hold);
  assert.equal(await points('big2-two'), before.two - hold);
  assert.equal(Number((await db.execute({ sql: 'SELECT reserved FROM big2_game_seats WHERE game_id = ? LIMIT 1', args: [ids.game] })).rows[0].reserved), hold);
  // A second game at the same table is refused while this one is being played.
  assert.equal((await request('POST', `/api/big2/rooms/${roomId}/start`, tokens['big2-one'])).status, 400);

  // Each player is shown their own hand and the other's count, and never the other's cards.
  const table = await request('GET', `/api/big2/rooms/${roomId}/table`, tokens['big2-two']);
  assert.equal(table.body.game.my_cards.length, 13);
  assert.deepEqual(table.body.game.players.map((row) => row.cards_left), [13, 13]);
  assert.equal(JSON.stringify(table.body).includes('private_state'), false);
  assert.equal(JSON.stringify(table.body.game.players).includes('rank'), false);

  // The opening hand is whoever holds ၃ ဒေါင့် — or, at a table of two where it was not dealt at
  // all, whoever holds the lowest card in play (services/big2-cards.js).
  const opener = table.body.game.turn_user_id;
  assert.ok([ids['big2-one'], ids['big2-two']].includes(opener));
  const openerToken = opener === ids['big2-one'] ? tokens['big2-one'] : tokens['big2-two'];
  const otherToken = opener === ids['big2-one'] ? tokens['big2-two'] : tokens['big2-one'];
  const openerHand = (await request('GET', `/api/big2/rooms/${roomId}/table`, openerToken)).body.game.my_cards;
  // Nobody plays out of turn, and nobody passes to a clear table — there is nothing to pass on.
  assert.equal((await request('POST', `/api/big2/games/${ids.game}/play`, otherToken, { cards: [openerHand[0]] })).status, 400);
  const noPass = await request('POST', `/api/big2/games/${ids.game}/pass`, openerToken);
  assert.equal(noPass.status, 400);
  assert.match(noPass.body.error, /pass/);
  ids.beforeGame = before;
  ids.hold = hold;
});

// The deal is random, so the hands are set here to play one game through exactly: ၃ ဒေါင့် has to be
// played first, the ၂ စပိတ် beats anything, and the loser is left holding one card.
test('a game is played out, and the players settle with each other less the house cut', async () => {
  const roomId = ids.room;
  const one = ids['big2-one'];
  const two = ids['big2-two'];
  const state = {
    order: [one, two],
    hands: {
      [one]: [{ rank: '3', suit: 'diamonds' }, { rank: '2', suit: 'spades' }],
      [two]: [{ rank: '5', suit: 'clubs' }, { rank: '7', suit: 'hearts' }],
    },
    table: null,
    passed: [],
    plays: [],
    turnMs: 30000,
    turnUserId: one,
    turnDeadlineMs: Date.now() + 600000,
    openingPlay: true,
  };
  // Entry money of 200 each is written onto the game as well, so the one figure the house takes a
  // cut of is in play: the winner's pot, and nothing of what is won off the cards.
  await db.execute({ sql: 'UPDATE big2_games SET private_state = ?, base_stake = 200 WHERE id = ?',
    args: [JSON.stringify(state), ids.game] });

  // The opening play has to include the ၃ ဒေါင့်.
  const refused = await request('POST', `/api/big2/games/${ids.game}/play`, tokens['big2-one'], { cards: [{ rank: '2', suit: 'spades' }] });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /၃ ဒေါင့်/);
  assert.equal((await request('POST', `/api/big2/games/${ids.game}/play`, tokens['big2-one'], { cards: [{ rank: '3', suit: 'diamonds' }] })).status, 200);

  // A card that cannot beat what is on the table is refused; the five of ညှင်း can.
  const tooLow = await request('POST', `/api/big2/games/${ids.game}/play`, tokens['big2-two'], { cards: [{ rank: '7', suit: 'hearts' }, { rank: '5', suit: 'clubs' }] });
  assert.equal(tooLow.status, 400); // two cards of different ranks are not a play at all
  assert.equal((await request('POST', `/api/big2/games/${ids.game}/play`, tokens['big2-two'], { cards: [{ rank: '5', suit: 'clubs' }] })).status, 200);

  // The ၂ စပိတ် is the last card: playing it ends the game and settles it.
  const last = await request('POST', `/api/big2/games/${ids.game}/play`, tokens['big2-one'], { cards: [{ rank: '2', suit: 'spades' }] });
  assert.equal(last.status, 200, JSON.stringify(last.body));
  assert.equal(last.body.finished, true);
  const settled = last.body.settlement.seats;
  const row = (userId) => settled.find((seat) => seat.userId === userId);
  assert.equal(row(one).won, true);
  assert.equal(row(one).cardsLeft, 0);
  assert.equal(row(two).cardsLeft, 1);
  // The pot is 200 and one card is left at 100 a card, so the winner takes 300 and the loser pays
  // it. The house's 5% is of the 200 pot alone — 10, and not a point of the 100 off the cards.
  assert.deepEqual([row(one).delta, row(two).delta], [300, -300]);
  assert.deepEqual([row(one).pot, row(two).pot], [200, 0]);
  assert.deepEqual([row(one).fee, row(two).fee], [10, 0]);
  assert.equal(settled.reduce((sum, seat) => sum + seat.delta, 0), 0);

  // The holds came back with the game's result in them, and the house has the fee.
  assert.equal(await points('big2-one'), ids.beforeGame.one + 300 - 10);
  assert.equal(await points('big2-two'), ids.beforeGame.two - 300);
  assert.equal(Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id = 1')).rows[0].balance), 10);
  const result = await request('GET', `/api/big2/games/${ids.game}/result`, tokens['big2-one']);
  assert.equal(result.body.status, 'settled');
  assert.equal(Number(result.body.winner_user_id), one);
  assert.equal(result.body.seats.reduce((sum, seat) => sum + Number(seat.delta), 0), 0);
  // And the table is free for the next game.
  assert.equal((await request('GET', `/api/big2/rooms/${roomId}/table`, tokens['big2-one'])).body.game, null);
});

test('a table is shut by whoever opened it, once nobody is playing', async () => {
  const roomId = ids.room;
  assert.equal((await request('POST', `/api/big2/rooms/${roomId}/close`, tokens['big2-two'])).status, 403);
  assert.equal((await request('POST', `/api/big2/rooms/${roomId}/leave`, tokens['big2-two'])).status, 200);
  assert.equal((await request('POST', `/api/big2/rooms/${roomId}/close`, tokens['big2-one'])).status, 200);
  assert.ok(!(await request('GET', '/api/big2/rooms', tokens['big2-one'])).body.some((row) => row.id === roomId));
});

// A player who walks out of a game, or whose phone stops answering, has a bot stand in for their
// seat: the table is not left waiting on somebody who is not there, and the game is still theirs —
// their own stake, their own win or loss. Looking at the table again hands it back to them.
test('a bot stands in for a seat whose player has gone, and hands it back when they ask', async () => {
  const room = (await request('POST', '/api/big2/rooms', tokens['big2-one'], { name: 'Stand in', seats: 2, per_card: 100 })).body;
  assert.equal((await request('POST', `/api/big2/rooms/${room.id}/join`, tokens['big2-two'])).status, 200);
  const started = await request('POST', `/api/big2/rooms/${room.id}/start`, tokens['big2-one']);
  assert.equal(started.status, 201, JSON.stringify(started.body));
  const gameId = started.body.id;

  // Nobody is stood in for to begin with.
  let view = (await request('GET', `/api/big2/rooms/${room.id}/table`, tokens['big2-one'])).body;
  assert.deepEqual(view.game.players.map((player) => player.bot_played), [false, false]);
  assert.equal(view.game.my_seat_bot_played, false);

  // The window runs out on whoever has the move: twenty seconds of doing nothing, which is what a
  // phone put down, an app closed or a player logged out looks like from here.
  const turn = view.game.turn_user_id;
  const awayToken = turn === ids['big2-one'] ? tokens['big2-one'] : tokens['big2-two'];
  const otherToken = turn === ids['big2-one'] ? tokens['big2-two'] : tokens['big2-one'];
  const away = (await db.execute({ sql: 'SELECT private_state FROM big2_games WHERE id = ?', args: [gameId] })).rows[0];
  const awayState = JSON.parse(away.private_state);
  awayState.turnDeadlineMs = 1;
  await db.execute({ sql: 'UPDATE big2_games SET private_state = ? WHERE id = ?', args: [JSON.stringify(awayState), gameId] });

  // Anybody reading the table is enough for the stand-in to happen and the bot to play the hand.
  view = (await request('GET', `/api/big2/rooms/${room.id}/table`, otherToken)).body;
  assert.ok(view.game === null || JSON.parse((await db.execute({ sql: 'SELECT private_state FROM big2_games WHERE id = ?', args: [gameId] })).rows[0].private_state).botFor.includes(turn),
    'the seat that went quiet should be stood in for');

  // Reading the table is not how the player gets it back — a phone left on a table reads it every
  // second and a half — so it is still stood in for when they look.
  if (view.game !== null) {
    const looked = (await request('GET', `/api/big2/rooms/${room.id}/table`, awayToken)).body;
    if (looked.game !== null) assert.equal(looked.game.my_seat_bot_played, true);
    // Asking for it is: ပြန်ကစားမည်.
    const resumed = await request('POST', `/api/big2/games/${gameId}/resume`, awayToken);
    assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
    const mine = (await request('GET', `/api/big2/rooms/${room.id}/table`, awayToken)).body;
    if (mine.game !== null) assert.equal(mine.game.my_seat_bot_played, false);
  }

  // Walking out of a game that is being played is allowed, and a bot plays the hand out.
  const left = await request('POST', `/api/big2/rooms/${room.id}/leave`, awayToken);
  assert.equal(left.status, 200, JSON.stringify(left.body));

  // The game is played out by whoever is left and the bot standing in, and settles with every seat.
  let guard = 0;
  let table = (await request('GET', `/api/big2/rooms/${room.id}/table`, otherToken)).body;
  while (guard < 160 && table.game) {
    guard += 1;
    const game = table.game;
    if (game.my_turn) {
      const order = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2'];
      const suits = ['diamonds', 'clubs', 'hearts', 'spades'];
      const value = (card) => order.indexOf(card.rank) * 4 + suits.indexOf(card.suit);
      const onTable = game.table?.cards ?? null;
      const card = onTable === null
        ? game.my_cards[0]
        : onTable.length === 1 ? game.my_cards.find((held) => value(held) > value(onTable[0])) : null;
      const answer = card
        ? await request('POST', `/api/big2/games/${game.id}/play`, otherToken, { cards: [card] })
        : await request('POST', `/api/big2/games/${game.id}/pass`, otherToken);
      assert.equal(answer.status, 200, JSON.stringify(answer.body));
    }
    table = (await request('GET', `/api/big2/rooms/${room.id}/table`, otherToken)).body;
  }
  assert.equal(table.game, null, 'the game should have been played out');
  assert.equal(table.last_result.seats.length, 2);
  assert.equal(table.last_result.seats.reduce((sum, seat) => sum + Number(seat.delta), 0), 0);

  // And the seat a bot had to stand in for is out of the room: its player was not there, so they
  // are not dealt into the next game.
  const members = (await db.execute({ sql: 'SELECT user_id FROM big2_room_members WHERE room_id = ?', args: [room.id] })).rows
    .map((member) => Number(member.user_id));
  assert.ok(!members.includes(turn), 'the player who was stood in for should have left the table');

  for (const token of [otherToken, tokens['big2-one'], tokens['big2-two']]) {
    await request('POST', `/api/big2/rooms/${room.id}/leave`, token);
  }
  await request('POST', `/api/big2/rooms/${room.id}/join`, tokens['big2-one']);
  assert.equal((await request('POST', `/api/big2/rooms/${room.id}/close`, tokens['big2-one'])).status, 200);
});

test("the admin's own tables are on the lobby, filled by the house's bots", async () => {
  const room = await request('POST', '/api/big2/rooms-admin', admin, { name: 'House table', seats: 4, per_card: 200 });
  assert.equal(room.status, 201, JSON.stringify(room.body));
  assert.equal(room.body.kind, 'public');
  // The admin does not sit at it; the house's bots do, so whoever walks in first can start a game
  // at once rather than waiting for three more people.
  assert.equal(room.body.people_count, 0);
  assert.equal(room.body.bot_count, 3);
  assert.equal(room.body.seats_left, 4);

  // A player walks in and the bots make room: four at the table, one of them a person.
  assert.equal((await request('POST', `/api/big2/rooms/${room.body.id}/join`, tokens['big2-three'])).status, 200);
  const seated = (await request('GET', '/api/big2/rooms', tokens['big2-three'])).body.find((row) => row.id === room.body.id);
  assert.equal(seated.people_count, 1);
  assert.equal(seated.bot_count, 3);
  assert.equal(seated.joined, true);
  assert.equal(seated.seats_left, 3); // three more people may still sit down
  assert.equal((await request('POST', `/api/big2/rooms/${room.body.id}/close`, tokens['big2-three'])).status, 403);

  // The admin changes what it is played for between games, and shuts it.
  const changed = await request('PATCH', `/api/big2/rooms-admin/${room.body.id}`, admin, { per_card: 300, settle_all: false });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  assert.equal(changed.body.per_card, 300);
  assert.equal(changed.body.settle_all, false);
  ids.houseRoom = room.body.id;
});

// A lone player at the house's table plays the bots, and the house wins and loses what they do.
test("a player plays the house's bots, and the house settles for them", async () => {
  const roomId = ids.houseRoom;
  const houseBefore = Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id = 1')).rows[0].balance);
  // The house needs enough behind its bots to stake them: a hand at 300 a card, three times over.
  await db.execute({ sql: 'UPDATE shan_house_wallet SET balance = ? WHERE id = 1', args: [houseBefore + 300000] });
  const before = await points('big2-three');

  const started = await request('POST', `/api/big2/rooms/${roomId}/start`, tokens['big2-three']);
  assert.equal(started.status, 201, JSON.stringify(started.body));
  assert.equal(started.body.my_cards.length, 13);
  assert.equal(started.body.players.length, 4);
  // Every bot that was dealt in has had its stake put up by the house, and holds nothing of its own.
  const botIds = (await db.execute("SELECT CAST(value AS INTEGER) AS id FROM settings WHERE key LIKE 'big2_bot_player_id_%'"))
    .rows.map((row) => Number(row.id));
  assert.equal(botIds.length, 3);

  // The bots answer by themselves: by the time the player is shown the table it is their turn, or
  // the game is already waiting on them.
  let guard = 0;
  let table = (await request('GET', `/api/big2/rooms/${roomId}/table`, tokens['big2-three'])).body;
  while (guard < 120 && table.game) {
    guard += 1;
    const game = table.game;
    if (!game.my_turn) {
      // Nothing for the player to do: the bots have the move and take it when the table is read.
      table = (await request('GET', `/api/big2/rooms/${roomId}/table`, tokens['big2-three'])).body;
      if (guard > 3 && table.game && !table.game.my_turn) break; // the bots are stuck — a bug
      continue;
    }
    // Play the lowest card that answers, or pass.
    const order = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2'];
    const suits = ['diamonds', 'clubs', 'hearts', 'spades'];
    const value = (card) => order.indexOf(card.rank) * 4 + suits.indexOf(card.suit);
    const onTable = game.table?.cards ?? null;
    const playable = onTable === null
      ? [game.my_cards[0]]
      : onTable.length === 1
        ? (() => { const card = game.my_cards.find((c) => value(c) > value(onTable[0])); return card ? [card] : null; })()
        : null;
    const answer = playable
      ? await request('POST', `/api/big2/games/${game.id}/play`, tokens['big2-three'], { cards: playable })
      : await request('POST', `/api/big2/games/${game.id}/pass`, tokens['big2-three']);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    table = (await request('GET', `/api/big2/rooms/${roomId}/table`, tokens['big2-three'])).body;
  }
  assert.equal(table.game, null, 'the game should have been played out');

  // Settled: somebody emptied their hand, every bot's wallet is back to nought, and whatever the
  // player won or lost the house has lost or won — the points never came from nowhere.
  const result = table.last_result;
  assert.ok(result, 'the table should show the game that was played');
  assert.equal(result.seats.length, 4);
  assert.equal(result.seats.filter((seat) => Number(seat.cards_left) === 0).length, 1);
  assert.equal(result.seats.reduce((sum, seat) => sum + Number(seat.delta), 0), 0);
  for (const bot of botIds) {
    const wallet = (await db.execute({ sql: 'SELECT balance FROM game_point_wallets WHERE user_id = ?', args: [bot] })).rows[0];
    assert.equal(Number(wallet?.balance ?? 0), 0, `bot ${bot} should hold nothing between games`);
  }
  const playerMoved = (await points('big2-three')) - before;
  const houseMoved = Number((await db.execute('SELECT balance FROM shan_house_wallet WHERE id = 1')).rows[0].balance)
    - (houseBefore + 300000);
  assert.equal(playerMoved + houseMoved, 0);

  // The table is free again, and the bots have taken their seats back for the next game.
  const after = (await request('GET', '/api/big2/rooms', tokens['big2-three'])).body.find((row) => row.id === roomId);
  assert.equal(after.playing, false);
  assert.equal(after.bot_count, 3);
  assert.equal((await request('POST', `/api/big2/rooms-admin/${roomId}/close`, admin)).status, 200);
  assert.equal((await request('GET', '/api/big2/rooms-admin', admin)).body.length, 0);
});
