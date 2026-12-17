import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createClient } from '@libsql/client';

test('all migrations run on a fresh isolated local database', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'shan-migrations-'));
  const url = pathToFileURL(join(directory, 'local.db')).href;
  process.env.TURSO_DATABASE_URL = url;
  delete process.env.TURSO_AUTH_TOKEN;
  let verify;
  try {
    await import('../scripts/migrate.mjs');
    await import('../scripts/migrate.mjs?repeat=1');
    verify = createClient({ url });
    const version = await verify.execute("SELECT value FROM settings WHERE key = 'schema_version'");
    assert.equal(Number(version.rows[0].value), 54);
    const dealer = await verify.execute("SELECT COUNT(*) AS n FROM pragma_table_info('users') WHERE name = 'dealer'");
    assert.equal(Number(dealer.rows[0].n), 1);
    const purchaseDealer = await verify.execute("SELECT COUNT(*) AS n FROM pragma_table_info('term_purchases') WHERE name = 'dealer_id'");
    assert.equal(Number(purchaseDealer.rows[0].n), 1);
    const tables = await verify.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('shan_rooms','shan_hands','shan_bets','shan_house_wallet','shan_house_transactions','shan_presence_sessions','game_point_wallets','game_point_vouchers')");
    assert.equal(tables.rows.length, 8);
    const rented = await verify.execute("SELECT COUNT(*) AS n FROM pragma_table_info('shan_rooms') WHERE name IN ('expires_at','paid_hours','paid_points')");
    assert.equal(Number(rented.rows[0].n), 3);
    // A room now carries what it is: private or public, and for a public one the admin's type and
    // the bankroll a normal room fixes (db/migrations/039).
    const kinds = await verify.execute("SELECT COUNT(*) AS n FROM pragma_table_info('shan_rooms') WHERE name IN ('kind','room_type','banker_bankroll')");
    assert.equal(Number(kinds.rows[0].n), 3);
    // A banker may put more on the bankroll while the turn runs, and what was added is remembered
    // so the profit fee is charged on winnings alone (db/migrations/040).
    const topup = await verify.execute("SELECT COUNT(*) AS n FROM pragma_table_info('shan_banker_turns') WHERE name = 'topped_up'");
    assert.equal(Number(topup.rows[0].n), 1);
    // Who banks a room is the room's own setting now, not one switch for the whole system
    // (db/migrations/041).
    const mode = await verify.execute("SELECT COUNT(*) AS n FROM pragma_table_info('shan_rooms') WHERE name = 'banker_mode'");
    assert.equal(Number(mode.rows[0].n), 1);
    // Big 2 is the second game and keeps its own tables (db/migrations/042).
    const big2 = await verify.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('big2_rooms','big2_room_members','big2_games','big2_game_seats')");
    assert.equal(big2.rows.length, 4);
    // ရာရှင် is the third, and keeps its own as well (db/migrations/043).
    const russian = await verify.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('russian_rooms','russian_room_members','russian_games','russian_game_seats')");
    assert.equal(russian.rows.length, 4);
    // One live game per table, and the three phases a game of it has.
    const onePerRoom = await verify.execute("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'russian_one_game_per_room'");
    assert.match(onePerRoom.rows[0].sql, /arranging/);
    // What a ရာရှင် table is played for, and what a finished game did pair by pair
    // (db/migrations/044).
    const stakes = await verify.execute("SELECT COUNT(*) AS n FROM pragma_table_info('russian_rooms') WHERE name IN ('top_rate','middle_rate','bottom_rate','top_trips_times','quads_times','straight_flush_times')");
    assert.equal(Number(stakes.rows[0].n), 6);
    const settled = await verify.execute("SELECT COUNT(*) AS n FROM pragma_table_info('russian_game_seats') WHERE name IN ('reserved','delta','fee')");
    assert.equal(Number(settled.rows[0].n), 3);
    const whyPaid = await verify.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'russian_game_pairs'");
    assert.equal(whyPaid.rows.length, 1);
    const rummy = await verify.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('myanmar_rummy_rooms','myanmar_rummy_members','myanmar_rummy_rounds')");
    assert.equal(rummy.rows.length, 3);
    assert.equal(Number((await verify.execute('SELECT balance FROM shan_house_wallet WHERE id = 1')).rows[0].balance), 0);
  } finally {
    verify?.close();
    try { rmSync(directory, { recursive: true, force: true }); } catch { /* SQLite may still hold the database on Windows. */ }
  }
});
