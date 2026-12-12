import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { applyLateUserColumns } from './helpers/late-user-columns.js';

// ရာရှင် over HTTP: a table, a deal, arranging, the lock, the showdown and the settlement.

const directory = mkdtempSync(join(tmpdir(), 'russian-api-'));
process.env.TURSO_DATABASE_URL = pathToFileURL(join(directory, 'russian.db')).href;
delete process.env.TURSO_AUTH_TOKEN;
delete process.env.SHAN_LOCAL_GAME;
process.env.JWT_SECRET = 'isolated-russian-api-test-secret';
const { db } = await import('../src/db.js');
const { app } = await import('../src/app.js');
const { signToken } = await import('../src/auth.js');
const { reconcileRussianGames } = await import('../src/services/russian-clock.js');

let server, base, admin;
const tokens = {};
const ids = {};

const points = async (name) => Number((await db.execute({
  sql: 'SELECT balance FROM game_point_wallets WHERE user_id = ?', args: [ids[name]],
})).rows[0].balance);

const api = async (path, { token, method = 'GET', body } = {}) => {
  const response = await fetch(`${base}/api${path}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
};

before(async () => {
  for (const file of ['db/schema.sql', 'db/seed.sql', 'db/migrations/030_shan_rooms.sql',
    'db/migrations/031_shan_game_state.sql', 'db/migrations/032_shan_house_wallet.sql',
    'db/migrations/033_shan_presence.sql', 'db/migrations/034_game_points.sql',
    'db/migrations/035_shan_minimum_points.sql', 'db/migrations/042_big2.sql',
    'db/migrations/043_russian.sql', 'db/migrations/044_russian_stakes.sql']) {
    await db.executeMultiple(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'));
  }
  await applyLateUserColumns(db);
  await db.execute('ALTER TABLE users ADD COLUMN dealer INTEGER NOT NULL DEFAULT 0');
  // With the ledger on, the house's cut of a win is recorded rather than quietly dropped, and the
  // house wallet can fund a bot's hold (services/russian-bot.js).
  await db.execute("INSERT OR REPLACE INTO settings(key, value) VALUES ('shan_house_ledger_enabled', '1')");
  await db.execute('UPDATE shan_house_wallet SET balance = 10000000 WHERE id = 1');
  for (const name of ['rs-one', 'rs-two', 'rs-three']) {
    const row = (await db.execute({ sql: `INSERT INTO users(username, password_hash, role, name, balance)
      VALUES (?, 'unused', 'user', ?, 0) RETURNING id, role`, args: [name, name] })).rows[0];
    ids[name] = Number(row.id);
    tokens[name] = signToken(row);
    await db.execute({ sql: 'INSERT INTO game_point_wallets(user_id, balance) VALUES (?, 200000)', args: [Number(row.id)] });
  }
  const adminRow = (await db.execute(`INSERT INTO users(username, password_hash, role, name)
    VALUES ('rs-admin', 'unused', 'admin', 'admin') RETURNING id, role`)).rows[0];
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

test('a Russian private room charges the disclosed hourly price and offers its timer', async () => {
  await db.execute("INSERT OR REPLACE INTO settings(key,value) VALUES ('russian_settings','{\"enabled\":true}'),('russian_room_hour_price','7')");
  const before = await points('rs-one');
  const made = await api('/russian/rooms', { token: tokens['rs-one'], method: 'POST', body: { name: 'Rent', rent_hours: 2, rent_price: 7 } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal(await points('rs-one'), before - 14);
  const status = await api(`/private-room-rent/russian/rooms/${made.body.id}`, { token: tokens['rs-one'] });
  assert.equal(status.status, 200);
  assert.equal(status.body.hour_price, 7);
  assert.ok(status.body.expires_at_ms > status.body.server_now_ms);
  await api(`/russian/rooms/${made.body.id}/close`, { token: tokens['rs-one'], method: 'POST', body: {} });
  assert.ok((await api('/admin-game-rooms/russian/closed', { token: admin })).body.some(row => row.id === made.body.id));
  assert.equal((await api(`/admin-game-rooms/russian/${made.body.id}`, { token: admin, method: 'DELETE' })).status, 200);
  assert.equal((await db.execute({ sql: 'SELECT status FROM russian_rooms WHERE id=?', args: [made.body.id] })).rows[0].status, 'closed');
  await db.execute("DELETE FROM settings WHERE key IN ('russian_settings','russian_room_hour_price')");
});

test('the game is not offered to players until the admin switches it on', async () => {
  assert.equal((await api('/russian/rooms', { token: tokens['rs-one'] })).status, 404);
  assert.equal((await api('/russian/features', { token: tokens['rs-one'] })).status, 404);
  // The admin's half answers either way, so the tables can be made ready before the doors open.
  const settings = await api('/russian/settings', { token: admin });
  assert.equal(settings.status, 200);
  assert.equal(settings.body.enabled, false);
  assert.equal(settings.body.wheel, 'second_highest');
  // The house's cut is five per cent out of the box, at every table and in both ways of settling.
  assert.equal(settings.body.fee_percent, 5);

  const on = await api('/russian/settings', { token: admin, method: 'PUT',
    body: { enabled: true, arrange_seconds: 60, showdown_seconds: 10, lock_after_seconds: 5 } });
  assert.equal(on.status, 200);
  assert.equal(on.body.enabled, true);
  assert.equal(on.body.arrange_seconds, 60);
  assert.equal((await api('/russian/features', { token: tokens['rs-one'] })).status, 200);
});

test('a player opens a table, another walks into it', async () => {
  const made = await api('/russian/rooms', { token: tokens['rs-one'], method: 'POST',
    body: { name: 'တက်စ် စားပွဲ', seats: 2, arrange_seconds: 60,
      top_rate: 100, middle_rate: 200, bottom_rate: 300,
      top_trips_times: 3, quads_times: 4, straight_flush_times: 5 } });
  assert.equal(made.status, 201);
  ids.room = made.body.id;
  // A players' own table settles by the figures the player who opened it set, and the lobby says
  // what a seat there must show to be dealt in.
  assert.equal(made.body.top_rate, 100);
  assert.equal(made.body.bottom_rate, 300);
  assert.equal(made.body.straight_flush_times, 5);
  assert.equal(made.body.hold, 100 * 3 + 200 * 5 + 300 * 5);
  // Opening a table is how its owner sits down at it, and a player's own table has no bots in it.
  assert.equal(made.body.people_count, 1);
  assert.equal(made.body.bot_count, 0);
  assert.equal(made.body.mode, 'all_pairs');

  const lobby = await api('/russian/rooms', { token: tokens['rs-two'] });
  assert.equal(lobby.body.length, 1);
  assert.equal(lobby.body[0].joined, false);
  assert.equal(lobby.body[0].seats_left, 1);

  assert.equal((await api(`/russian/rooms/${ids.room}/join`, { token: tokens['rs-two'], method: 'POST' })).status, 200);
  // Two seats, both taken: a third player is turned away rather than squeezed in.
  const full = await api(`/russian/rooms/${ids.room}/join`, { token: tokens['rs-three'], method: 'POST' });
  assert.equal(full.status, 400);
  assert.match(full.body.error ?? full.body.message ?? '', /ပြည့်/);
});

test('only the owner deals, and the deal gives each seat thirteen cards and nobody else any', async () => {
  const notOwner = await api(`/russian/rooms/${ids.room}/start`, { token: tokens['rs-two'], method: 'POST' });
  assert.equal(notOwner.status, 403);

  const started = await api(`/russian/rooms/${ids.room}/start`, { token: tokens['rs-one'], method: 'POST' });
  assert.equal(started.status, 201);
  ids.game = started.body.id;
  assert.equal(started.body.status, 'arranging');
  assert.equal(started.body.rules.suit_tiebreak, true);
  assert.equal(started.body.my_cards.length, 13);
  assert.equal(started.body.seats.length, 2);
  assert.ok(started.body.arrange_deadline_ms > started.body.server_now_ms);
  // Nothing is arranged yet, and nothing is a foul yet.
  assert.equal(started.body.my_submitted, false);
  assert.equal(started.body.my_check.complete, false);
  assert.equal(started.body.my_check.foul, false);

  // A table cannot be dealt twice.
  assert.equal((await api(`/russian/rooms/${ids.room}/start`, { token: tokens['rs-one'], method: 'POST' })).status, 400);
});

test('a seat is shown its own hand and NOT anybody else\'s', async () => {
  const one = await api(`/russian/rooms/${ids.room}/table`, { token: tokens['rs-one'] });
  const two = await api(`/russian/rooms/${ids.room}/table`, { token: tokens['rs-two'] });
  const mine = one.body.game.my_cards.map((card) => `${card.rank}${card.suit}`);
  const theirs = two.body.game.my_cards.map((card) => `${card.rank}${card.suit}`);
  assert.equal(mine.length, 13);
  assert.equal(theirs.length, 13);
  // The two hands are different cards, and neither payload mentions the other's.
  assert.equal(mine.filter((card) => theirs.includes(card)).length, 0);
  // What the payload says about the other seat: that it exists, and whether it has finished. No
  // cards, no counts, no hints.
  const other = one.body.game.seats.find((seat) => seat.user_id !== ids['rs-one']);
  assert.deepEqual(Object.keys(other).sort(), ['auto_arranged', 'bot', 'seat', 'submitted', 'user_id']);
  assert.equal(other.submitted, false);
  // And the result of a game still being arranged is never served at all.
  assert.equal((await api(`/russian/games/${ids.game}/result`, { token: tokens['rs-one'] })).status, 404);
});

test('ဖဲစီပေး offers a legal arrangement of the seat\'s own hand', async () => {
  const suggested = await api(`/russian/games/${ids.game}/suggest`, { token: tokens['rs-one'] });
  assert.equal(suggested.status, 200);
  assert.equal(suggested.body.top.length, 3);
  assert.equal(suggested.body.middle.length, 5);
  assert.equal(suggested.body.bottom.length, 5);
  assert.equal(suggested.body.check.complete, true);
  assert.equal(suggested.body.check.foul, false);
  // It arranges nothing by itself: the player still has to submit it.
  const table = await api(`/russian/rooms/${ids.room}/table`, { token: tokens['rs-one'] });
  assert.equal(table.body.game.my_submitted, false);
  ids.suggestion = suggested.body;
});

test('a draft is saved as it is built, and cards that were never dealt are refused', async () => {
  const hand = (await api(`/russian/rooms/${ids.room}/table`, { token: tokens['rs-one'] })).body.game.my_cards;
  // Half-built: accepted, kept, and not a foul.
  const part = await api(`/russian/games/${ids.game}/arrange`, { token: tokens['rs-one'], method: 'POST',
    body: { top: hand.slice(0, 2) } });
  assert.equal(part.status, 200);
  assert.equal(part.body.submitted, false);
  assert.equal(part.body.check.placed, 2);
  assert.equal(part.body.check.foul, false);
  // And it comes back on the next read, which is what makes a dropped connection cost nothing.
  const back = await api(`/russian/rooms/${ids.room}/table`, { token: tokens['rs-one'] });
  assert.equal(back.body.game.my_draft.top.length, 2);

  // A card from the other seat's hand, a card twice over, and a part-built submit: all refused.
  const theirs = (await api(`/russian/rooms/${ids.room}/table`, { token: tokens['rs-two'] })).body.game.my_cards;
  const planted = await api(`/russian/games/${ids.game}/arrange`, { token: tokens['rs-one'], method: 'POST',
    body: { top: [theirs[0], hand[1], hand[2]] } });
  assert.equal(planted.status, 400);
  const twice = await api(`/russian/games/${ids.game}/arrange`, { token: tokens['rs-one'], method: 'POST',
    body: { top: [hand[0], hand[0], hand[1]] } });
  assert.equal(twice.status, 400);
  const early = await api(`/russian/games/${ids.game}/arrange`, { token: tokens['rs-one'], method: 'POST',
    body: { top: hand.slice(0, 3), submit: true } });
  assert.equal(early.status, 400);
  // The refusals changed nothing: the draft is still the two cards that were accepted.
  const still = await api(`/russian/rooms/${ids.room}/table`, { token: tokens['rs-one'] });
  assert.equal(still.body.game.my_draft.top.length, 2);
});

test('a foul is a verdict, not an error — the arrangement stands', async () => {
  const hand = (await api(`/russian/rooms/${ids.room}/table`, { token: tokens['rs-one'] })).body.game.my_cards;
  // Deliberately the wrong way round: the strongest five at the top of the hand go in the middle
  // and the weakest in the bottom, which fouls far more often than not.
  const sorted = [...hand];
  let fouled = null;
  for (const [top, middle, bottom] of [
    [sorted.slice(10, 13), sorted.slice(5, 10), sorted.slice(0, 5)],
    [sorted.slice(0, 3), sorted.slice(8, 13), sorted.slice(3, 8)],
  ]) {
    const sent = await api(`/russian/games/${ids.game}/arrange`, { token: tokens['rs-one'], method: 'POST',
      body: { top, middle, bottom } });
    assert.equal(sent.status, 200);        // never an error, whatever the verdict
    assert.equal(sent.body.check.complete, true);
    if (sent.body.check.foul) { fouled = sent.body.check; break; }
  }
  if (fouled) {
    assert.ok(['top_beats_middle', 'middle_beats_bottom'].includes(fouled.reason));
    assert.match(fouled.message, /ဖဲပျက်/);
  }
  // Then both seats submit the house's own arrangement, which never fouls.
  for (const player of ['rs-one', 'rs-two']) {
    const best = (await api(`/russian/games/${ids.game}/suggest`, { token: tokens[player] })).body;
    const sent = await api(`/russian/games/${ids.game}/arrange`, { token: tokens[player], method: 'POST',
      body: { top: best.top, middle: best.middle, bottom: best.bottom, submit: true } });
    assert.equal(sent.status, 200);
    assert.equal(sent.body.submitted, true);
    assert.equal(sent.body.check.foul, false);
  }
});

test('the table locks itself once every seat has finished, and then every hand is face up', async () => {
  // Reading the table is what moves it on: both seats have submitted, so this read locks it.
  const table = await api(`/russian/rooms/${ids.room}/table`, { token: tokens['rs-one'] });
  assert.equal(table.body.game.status, 'showdown');
  assert.equal(table.body.game.lock_reason, 'all_submitted');
  assert.ok(table.body.game.showdown_until_ms > table.body.game.server_now_ms);
  // Every seat's three hands, with what each one is, including the other player's.
  for (const seat of table.body.game.seats) {
    assert.equal(seat.top.length, 3);
    assert.equal(seat.middle.length, 5);
    assert.equal(seat.bottom.length, 5);
    assert.equal(seat.fouled, false);
    assert.ok(seat.categories.bottom.label.length > 0);
  }
  // Nothing may be rearranged now.
  const late = await api(`/russian/games/${ids.game}/arrange`, { token: tokens['rs-one'], method: 'POST',
    body: { top: table.body.game.seats[0].top } });
  assert.equal(late.status, 404);

  // And the showdown says who won each tier — the comparison, not the money, which is not written.
  const result = await api(`/russian/games/${ids.game}/result`, { token: tokens['rs-one'] });
  assert.equal(result.status, 200);
  assert.equal(result.body.pairs.length, 1);
  for (const tier of ['top', 'middle', 'bottom']) {
    assert.ok([-1, 0, 1].includes(result.body.pairs[0][tier]));
  }
  assert.ok(['tiers', 'scoop'].includes(result.body.pairs[0].reason));
});

test('the result waits ten seconds and a participant starts the next game by closing it', async () => {
  assert.equal((await api(`/russian/games/${ids.game}/result/close`, { token: tokens['rs-two'], method: 'POST' })).status, 400);
  assert.equal((await api(`/russian/games/${ids.game}/result/close`, { token: tokens['rs-three'], method: 'POST' })).status, 403);
  await db.execute({ sql: 'UPDATE russian_games SET showdown_until_ms = 1 WHERE id = ?', args: [ids.game] });
  const stillOpen = await api(`/russian/rooms/${ids.room}/table`, { token: tokens['rs-one'] });
  assert.equal(stillOpen.body.game.status, 'showdown');
  const close = await api(`/russian/games/${ids.game}/result/close`, { token: tokens['rs-two'], method: 'POST' });
  assert.equal(close.body.started, true);
  const freed = await api(`/russian/rooms/${ids.room}/table`, { token: tokens['rs-one'] });
  assert.equal(freed.body.game.status, 'arranging');
  // The game that is over is still there to read back, and is now the table's last result.
  assert.equal(freed.body.last_result.id, ids.game);
  assert.equal(freed.body.last_result.status, 'settled');
  assert.equal((await api(`/russian/games/${ids.game}/result/close`, { token: tokens['rs-two'], method: 'POST' })).body.started, false);
});

test('a seat that never finishes is arranged for by the house, not fouled', async () => {
  const game = (await api(`/russian/rooms/${ids.room}/table`, { token: tokens['rs-one'] })).body.game;
  // One seat submits; the other never does, and the window runs out.
  const best = (await api(`/russian/games/${game.id}/suggest`, { token: tokens['rs-one'] })).body;
  await api(`/russian/games/${game.id}/arrange`, { token: tokens['rs-one'], method: 'POST',
    body: { top: best.top, middle: best.middle, bottom: best.bottom, submit: true } });
  await db.execute({ sql: 'UPDATE russian_games SET arrange_deadline_ms = 1 WHERE id = ?', args: [game.id] });

  const locked = (await api(`/russian/rooms/${ids.room}/table`, { token: tokens['rs-two'] })).body.game;
  assert.equal(locked.status, 'showdown');
  assert.equal(locked.lock_reason, 'timeout');
  const absent = locked.seats.find((seat) => seat.user_id === ids['rs-two']);
  assert.equal(absent.auto_arranged, true);
  assert.equal(absent.fouled, false);          // a lost signal is not a bad decision
  assert.equal(absent.top.length, 3);
  const present = locked.seats.find((seat) => seat.user_id === ids['rs-one']);
  assert.equal(present.auto_arranged, false);
});

test('the house\'s own table seats bots, and they have arranged before the player has', async () => {
  const made = await api('/russian/rooms-admin', { token: admin, method: 'POST',
    body: { name: 'အများသုံး ရာရှင်', seats: 4, mode: 'vs_dealer' } });
  assert.equal(made.status, 201);
  const roomId = made.body.id;
  assert.equal(made.body.people_count, 0);
  assert.equal(made.body.bot_count, 3);        // the house keeps its own table filled

  await api(`/russian/rooms/${roomId}/join`, { token: tokens['rs-three'], method: 'POST' });
  const started = await api(`/russian/rooms/${roomId}/start`, { token: tokens['rs-three'], method: 'POST' });
  assert.equal(started.status, 201);
  assert.equal(started.body.seats.length, 4);
  assert.equal(started.body.mode, 'vs_dealer');
  assert.equal(started.body.dealer_user_id, ids['rs-three']);
  // Every bot has already arranged; the table waits only for the player.
  const bots = started.body.seats.filter((seat) => seat.bot);
  assert.equal(bots.length, 3);
  assert.ok(bots.every((seat) => seat.submitted));
  assert.equal(started.body.seats.find((seat) => !seat.bot).submitted, false);
  ids.publicRoom = roomId;
  ids.publicGame = started.body.id;
});

test('ဒိုင်ဖမ်း: the ဒိုင် calls the table, but not before the room\'s floor has passed', async () => {
  const early = await api(`/russian/games/${ids.publicGame}/lock`, { token: tokens['rs-three'], method: 'POST' });
  assert.equal(early.status, 403);            // lock_after_seconds has not passed yet

  // Nor may anybody else call it, ever.
  assert.equal((await api(`/russian/games/${ids.publicGame}/lock`, { token: tokens['rs-one'], method: 'POST' })).status, 403);

  await db.execute({ sql: `UPDATE russian_games SET private_state = json_set(private_state, '$.lockAfterMs', 1) WHERE id = ?`,
    args: [ids.publicGame] });
  const locked = await api(`/russian/games/${ids.publicGame}/lock`, { token: tokens['rs-three'], method: 'POST' });
  assert.equal(locked.status, 200);
  assert.equal(locked.body.reason, 'dealer');

  const table = (await api(`/russian/rooms/${ids.publicRoom}/table`, { token: tokens['rs-three'] })).body.game;
  assert.equal(table.status, 'showdown');
  assert.equal(table.locked_by, ids['rs-three']);
  assert.equal(table.lock_reason, 'dealer');
  // At a ဒိုင် table every player is compared with the ဒိုင် and never with each other: four seats,
  // three comparisons.
  const result = await api(`/russian/games/${ids.publicGame}/result`, { token: tokens['rs-three'] });
  assert.equal(result.body.pairs.length, 3);
  assert.ok(result.body.pairs.every((pair) => [pair.a, pair.b].includes(ids['rs-three'])));
});

test('the hold comes out of every wallet when the cards come out', async () => {
  // A fresh two-seat table, so the figures can be followed all the way through.
  const made = await api('/russian/rooms', { token: tokens['rs-one'], method: 'POST',
    body: { name: 'ငွေစားပွဲ', seats: 2, arrange_seconds: 60,
      top_rate: 100, middle_rate: 200, bottom_rate: 300,
      top_trips_times: 3, quads_times: 4, straight_flush_times: 5 } });
  const roomId = made.body.id;
  const hold = made.body.hold;
  assert.equal(hold, 2800);
  await api(`/russian/rooms/${roomId}/join`, { token: tokens['rs-two'], method: 'POST' });

  const before = { one: await points('rs-one'), two: await points('rs-two') };
  const started = await api(`/russian/rooms/${roomId}/start`, { token: tokens['rs-one'], method: 'POST' });
  assert.equal(started.status, 201);
  // The worst the table can ask of a seat is held out of it before a card is arranged.
  assert.equal(await points('rs-one'), before.one - hold);
  assert.equal(await points('rs-two'), before.two - hold);
  assert.equal(started.body.my_reserved, hold);
  assert.deepEqual(started.body.rates, { top: 100, middle: 200, bottom: 300 });
  assert.deepEqual(started.body.times, { top_trips: 3, quads: 4, straight_flush: 5 });

  // Both play the house's own arrangement, so neither fouls.
  for (const player of ['rs-one', 'rs-two']) {
    const best = (await api(`/russian/games/${started.body.id}/suggest`, { token: tokens[player] })).body;
    await api(`/russian/games/${started.body.id}/arrange`, { token: tokens[player], method: 'POST',
      body: { top: best.top, middle: best.middle, bottom: best.bottom, submit: true } });
  }
  const table = await api(`/russian/rooms/${roomId}/table`, { token: tokens['rs-one'] });
  assert.equal(table.body.game.status, 'showdown');

  // The hold is back, less whatever the game actually came to, and the two deltas cancel.
  const after = { one: await points('rs-one'), two: await points('rs-two') };
  const seats = table.body.game.seats;
  const mine = seats.find((row) => row.user_id === ids['rs-one']);
  const theirs = seats.find((row) => row.user_id === ids['rs-two']);
  assert.equal(mine.delta + theirs.delta, 0, 'the table did not balance');
  assert.equal(after.one, before.one + mine.delta - mine.fee);
  assert.equal(after.two, before.two + theirs.delta - theirs.fee);
  // Nobody can be asked for more than was held from them.
  assert.ok(-mine.delta <= hold && -theirs.delta <= hold);
  ids.settledRoom = roomId;
  ids.settledGame = started.body.id;
});

test('what every pair came to is written down, tier by tier', async () => {
  const result = await api(`/russian/games/${ids.settledGame}/result`, { token: tokens['rs-one'] });
  assert.equal(result.status, 200);
  assert.equal(result.body.pairs.length, 1);
  const [pair] = result.body.pairs;
  assert.deepEqual(result.body.rates, { top: 100, middle: 200, bottom: 300 });
  // Each tier says who won it and what that was worth, the အဆ already in the figure.
  for (const tier of ['top', 'middle', 'bottom']) {
    assert.ok([-1, 0, 1].includes(pair[tier]));
    const rate = result.body.rates[tier];
    const points = pair[`${tier}_points`];
    assert.equal(points % rate, 0, `${tier} paid ${points}, which is not a multiple of ${rate}`);
    if (pair[tier] === 0) assert.equal(points, 0);
    else assert.ok(points >= rate);
  }
  // And the three tiers add up to what the pair as a whole came to.
  const summed = ['top', 'middle', 'bottom']
    .reduce((total, tier) => total + pair[tier] * pair[`${tier}_points`], 0);
  assert.equal(pair.points, summed);
  // Which is what each seat's own figure is made of.
  const a = result.body.seats.find((row) => row.user_id === pair.a);
  assert.equal(a.delta, pair.points);
});

test('a seat that cannot cover the worst the table can ask is not dealt in', async () => {
  // rs-three has points but the table is dear enough that it cannot cover the hold.
  const before = await points('rs-three');
  const made = await api('/russian/rooms', { token: tokens['rs-three'], method: 'POST',
    body: { name: 'အလွန်ကြီး', seats: 2, arrange_seconds: 60,
      top_rate: 10000, middle_rate: 10000, bottom_rate: 10000,
      top_trips_times: 20, quads_times: 20, straight_flush_times: 20 } });
  assert.equal(made.status, 201);
  assert.equal(made.body.hold, 10000 * 20 * 3);
  await api(`/russian/rooms/${made.body.id}/join`, { token: tokens['rs-one'], method: 'POST' });
  const refused = await api(`/russian/rooms/${made.body.id}/start`, { token: tokens['rs-three'], method: 'POST' });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error ?? refused.body.message ?? '', /ပွိုင့် မလုံလောက်/);
  // And nothing was taken from anybody for a game that never started: the whole deal is one
  // transaction, so a seat that cannot pay rolls the other seats' holds back with it.
  assert.equal(await points('rs-three'), before);
  await api(`/russian/rooms/${made.body.id}/close`, { token: tokens['rs-three'], method: 'POST' });
});

test('the admin\'s ceilings bound a players\' table and not the house\'s own', async () => {
  // A ceiling below the house's own figure is raised to it — a players' table may always be set to
  // whatever the house plays its own tables for — so the house's figures come down first.
  await api('/russian/settings', { token: admin, method: 'PUT',
    body: { top_rate: 100, middle_rate: 100, bottom_rate: 200,
      top_trips_times: 2, quads_times: 2, straight_flush_times: 3, rate_max: 500, times_max: 4 } });
  const ceilings = await api('/russian/settings', { token: admin });
  assert.equal(ceilings.body.rate_max, 500);
  assert.equal(ceilings.body.times_max, 4);
  // A player asking for more than the ceiling is refused, and told the figure.
  const tooDear = await api('/russian/rooms', { token: tokens['rs-one'], method: 'POST',
    body: { seats: 2, bottom_rate: 900 } });
  assert.equal(tooDear.status, 400);
  assert.match(tooDear.body.error ?? tooDear.body.message ?? '', /အများဆုံး 500/);
  const tooMany = await api('/russian/rooms', { token: tokens['rs-one'], method: 'POST',
    body: { seats: 2, quads_times: 9 } });
  assert.equal(tooMany.status, 400);
  assert.match(tooMany.body.error ?? tooMany.body.message ?? '', /အများဆုံး 4 ဆ/);
  // Inside the ceiling it is the player's own figure that stands, not the admin's.
  const fine = await api('/russian/rooms', { token: tokens['rs-one'], method: 'POST',
    body: { seats: 2, top_rate: 50, middle_rate: 60, bottom_rate: 70, quads_times: 2 } });
  assert.equal(fine.status, 201);
  assert.equal(fine.body.top_rate, 50);
  assert.equal(fine.body.bottom_rate, 70);
  assert.equal(fine.body.quads_times, 2);
  await api(`/russian/rooms/${fine.body.id}/close`, { token: tokens['rs-one'], method: 'POST' });

  // The house's own table is the admin's and is not held to the ceilings meant for players.
  const house = await api('/russian/rooms-admin', { token: admin, method: 'POST',
    body: { name: 'အများသုံး ထိပ်တန်း', seats: 2, bottom_rate: 5000, straight_flush_times: 12 } });
  assert.equal(house.status, 201);
  assert.equal(house.body.bottom_rate, 5000);
  assert.equal(house.body.straight_flush_times, 12);
  await api(`/russian/rooms-admin/${house.body.id}/close`, { token: admin, method: 'POST' });
  // A ceiling the house's own figure pushed up stays up: setting it to 4 while the house itself
  // pays 12 for a စထရိတ်ဖလပ် would refuse a players' table the house plays.
  await api('/russian/settings', { token: admin, method: 'PUT',
    body: { straight_flush_times: 5, rate_max: 10000, times_max: 20 } });
});

test('the house\'s figures are what its own tables are opened with', async () => {
  await api('/russian/settings', { token: admin, method: 'PUT',
    body: { top_rate: 300, middle_rate: 400, bottom_rate: 500, top_trips_times: 2, quads_times: 6,
      straight_flush_times: 7, fee_percent: 10 } });
  const house = await api('/russian/rooms-admin', { token: admin, method: 'POST',
    body: { name: 'အများသုံး ရာရှင်', seats: 4, mode: 'vs_dealer' } });
  assert.equal(house.status, 201);
  // Opened with nothing said about the stakes, so the admin's own figures are what it carries.
  assert.equal(house.body.top_rate, 300);
  assert.equal(house.body.middle_rate, 400);
  assert.equal(house.body.bottom_rate, 500);
  assert.equal(house.body.quads_times, 6);
  // At a ဒိုင် table the ဒိုင် faces the whole table, so the two holds differ.
  assert.equal(house.body.hold, 300 * 2 + 400 * 7 + 500 * 7);
  assert.equal(house.body.dealer_hold, house.body.hold * 3);

  // A player's own table opened the same way starts from those figures too — they are the offer,
  // and the player may change them (GET /russian/features).
  const terms = await api('/russian/features', { token: tokens['rs-one'] });
  assert.equal(terms.body.terms.top_rate, 300);
  assert.equal(terms.body.terms.rate_max, 10000);
  assert.equal(terms.body.terms.times_max, 20);
  await api(`/russian/rooms-admin/${house.body.id}/close`, { token: admin, method: 'POST' });
  await api('/russian/settings', { token: admin, method: 'PUT', body: { fee_percent: 5 } });
});

test('the house takes its cut of a win, and nothing from a loss', async () => {
  await api('/russian/settings', { token: admin, method: 'PUT', body: { fee_percent: 10 } });
  const made = await api('/russian/rooms', { token: tokens['rs-one'], method: 'POST',
    body: { name: 'အကောက် စမ်း', seats: 2, arrange_seconds: 60,
      top_rate: 100, middle_rate: 100, bottom_rate: 100 } });
  const roomId = made.body.id;
  await api(`/russian/rooms/${roomId}/join`, { token: tokens['rs-two'], method: 'POST' });
  const started = await api(`/russian/rooms/${roomId}/start`, { token: tokens['rs-one'], method: 'POST' });
  for (const player of ['rs-one', 'rs-two']) {
    const best = (await api(`/russian/games/${started.body.id}/suggest`, { token: tokens[player] })).body;
    await api(`/russian/games/${started.body.id}/arrange`, { token: tokens[player], method: 'POST',
      body: { top: best.top, middle: best.middle, bottom: best.bottom, submit: true } });
  }
  const seats = (await api(`/russian/rooms/${roomId}/table`, { token: tokens['rs-one'] })).body.game.seats;
  for (const seat of seats) {
    // A tenth of a win, rounded down; a loser is never charged for losing.
    assert.equal(seat.fee, seat.delta > 0 ? Math.floor(seat.delta / 10) : 0);
  }
  // And what the house took is in its ledger rather than nowhere.
  const ledger = await db.execute({
    sql: "SELECT COUNT(*) AS n FROM shan_house_transactions WHERE type = 'fee' AND note LIKE ?",
    args: [`%game ${started.body.id} fee%`],
  });
  const won = seats.filter((seat) => seat.delta > 0 && seat.fee > 0).length;
  assert.equal(Number(ledger.rows[0].n), won);
  // Put the house's own figure back, which is the five per cent every table is played at.
  await api('/russian/settings', { token: admin, method: 'PUT', body: { fee_percent: 5 } });
  await api(`/russian/rooms/${roomId}/leave`, { token: tokens['rs-two'], method: 'POST' });
});

test('a table played for nothing still plays, and costs nobody anything', async () => {
  const made = await api('/russian/rooms', { token: tokens['rs-one'], method: 'POST',
    body: { name: 'စမ်းသပ် စားပွဲ', seats: 2, arrange_seconds: 60,
      top_rate: 0, middle_rate: 0, bottom_rate: 0 } });
  assert.equal(made.body.hold, 0);
  await api(`/russian/rooms/${made.body.id}/join`, { token: tokens['rs-two'], method: 'POST' });
  const before = await points('rs-one');
  const started = await api(`/russian/rooms/${made.body.id}/start`, { token: tokens['rs-one'], method: 'POST' });
  assert.equal(started.body.my_reserved, 0);
  assert.equal(await points('rs-one'), before);          // nothing held
  for (const player of ['rs-one', 'rs-two']) {
    const best = (await api(`/russian/games/${started.body.id}/suggest`, { token: tokens[player] })).body;
    await api(`/russian/games/${started.body.id}/arrange`, { token: tokens[player], method: 'POST',
      body: { top: best.top, middle: best.middle, bottom: best.bottom, submit: true } });
  }
  const table = await api(`/russian/rooms/${made.body.id}/table`, { token: tokens['rs-one'] });
  assert.equal(table.body.game.status, 'showdown');
  // The tiers were still compared and still won; they were simply worth nothing.
  const pairs = (await api(`/russian/games/${started.body.id}/result`, { token: tokens['rs-one'] })).body.pairs;
  assert.equal(pairs[0].points, 0);
  assert.equal(await points('rs-one'), before);
});

test('the house takes five per cent both ways round, and from winnings alone', async () => {
  // The cut is the house's own, so it is the admin's figure at every table — a player who opens a
  // table says what it is played for and never what the house takes. Which makes this the figure
  // to pin down in both ways of settling (services/russian-settings.js).
  const settings = await api('/russian/settings', { token: admin });
  assert.equal(settings.body.fee_percent, 5);

  for (const mode of ['all_pairs', 'vs_dealer']) {
    const made = await api('/russian/rooms', { token: tokens['rs-one'], method: 'POST',
      body: { name: `5% ${mode}`, seats: 2, mode, arrange_seconds: 60,
        top_rate: 1000, middle_rate: 1000, bottom_rate: 1000 } });
    assert.equal(made.status, 201);
    const roomId = made.body.id;
    await api(`/russian/rooms/${roomId}/join`, { token: tokens['rs-two'], method: 'POST' });
    const started = await api(`/russian/rooms/${roomId}/start`, { token: tokens['rs-one'], method: 'POST' });
    assert.equal(started.status, 201);
    // A players' own table carries the house's figure whatever the player set about anything else.
    assert.equal(started.body.fee_percent, 5);
    for (const player of ['rs-one', 'rs-two']) {
      const best = (await api(`/russian/games/${started.body.id}/suggest`, { token: tokens[player] })).body;
      await api(`/russian/games/${started.body.id}/arrange`, { token: tokens[player], method: 'POST',
        body: { top: best.top, middle: best.middle, bottom: best.bottom, submit: true } });
    }
    const seats = (await api(`/russian/rooms/${roomId}/table`, { token: tokens['rs-one'] })).body.game.seats;
    assert.equal(seats.reduce((total, seat) => total + seat.delta, 0), 0, `${mode} did not balance`);
    for (const seat of seats) {
      // A twentieth of a win, rounded down; nothing at all from a loss or a level game.
      assert.equal(seat.fee, seat.delta > 0 ? Math.floor(seat.delta / 20) : 0,
        `${mode}: the cut on a delta of ${seat.delta} was ${seat.fee}`);
    }
    await api(`/russian/rooms/${roomId}/leave`, { token: tokens['rs-two'], method: 'POST' });
  }
});

test('the clock settles abandoned hands but waits for a player to close the result', async () => {
  const made = await api('/russian/rooms', { token: tokens['rs-three'], method: 'POST',
    body: { name: 'clock recovery', seats: 2, arrange_seconds: 60,
      top_rate: 100, middle_rate: 100, bottom_rate: 100 } });
  assert.equal(made.status, 201);
  assert.equal((await api(`/russian/rooms/${made.body.id}/join`, { token: tokens['rs-two'], method: 'POST' })).status, 200);
  const started = await api(`/russian/rooms/${made.body.id}/start`, { token: tokens['rs-three'], method: 'POST' });
  assert.equal(started.status, 201);
  const gameId = started.body.id;
  const game = (await db.execute({ sql: 'SELECT arrange_deadline_ms FROM russian_games WHERE id = ?', args: [gameId] })).rows[0];
  await reconcileRussianGames(Number(game.arrange_deadline_ms) + 1);
  const showdown = (await db.execute({ sql: 'SELECT status, showdown_until_ms FROM russian_games WHERE id = ?', args: [gameId] })).rows[0];
  assert.equal(showdown.status, 'showdown');
  const before = await points('rs-three');
  await reconcileRussianGames(Number(showdown.showdown_until_ms) + 1);
  await reconcileRussianGames(Number(showdown.showdown_until_ms) + 1);
  assert.equal((await db.execute({ sql: 'SELECT status FROM russian_games WHERE id = ?', args: [gameId] })).rows[0].status, 'showdown');
  assert.equal(await points('rs-three'), before);
});
