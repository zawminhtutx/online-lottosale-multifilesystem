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
    assert.equal(Number(version.rows[0].value), 42);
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
    assert.equal(Number((await verify.execute('SELECT balance FROM shan_house_wallet WHERE id = 1')).rows[0].balance), 0);
  } finally {
    verify?.close();
    try { rmSync(directory, { recursive: true, force: true }); } catch { /* SQLite may still hold the database on Windows. */ }
  }
});
