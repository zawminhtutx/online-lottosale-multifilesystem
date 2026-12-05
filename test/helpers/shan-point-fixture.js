import { readFileSync } from 'node:fs';

// Legacy game suites specify setup balances on users; mirror those fixture-only
// setup writes into point wallets. Production has no such triggers.
export async function enablePointFixture(db, { ledger = false, startAt = 32 } = {}) {
  for (const version of [32, 33, 34, 35]) {
    if (version < startAt) continue;
    const file = { 32: '032_shan_house_wallet.sql', 33: '033_shan_presence.sql', 34: '034_game_points.sql', 35: '035_shan_minimum_points.sql' }[version];
    await db.executeMultiple(readFileSync(new URL(`../../db/migrations/${file}`, import.meta.url), 'utf8'));
  }
  await db.executeMultiple(`
    CREATE TRIGGER fixture_user_insert AFTER INSERT ON users BEGIN
      INSERT INTO game_point_wallets(user_id,balance) VALUES (NEW.id, MAX(0, NEW.balance));
    END;
    CREATE TRIGGER fixture_user_update AFTER UPDATE OF balance ON users BEGIN
      INSERT INTO game_point_wallets(user_id,balance) VALUES (NEW.id, MAX(0, NEW.balance))
      ON CONFLICT(user_id) DO UPDATE SET balance = excluded.balance;
    END;
  `);
  if (!ledger) await db.execute("DELETE FROM settings WHERE key = 'shan_house_ledger_enabled'");
  await db.execute({ sql: "INSERT INTO settings(key,value) VALUES ('shan_bot_settings',?)", args: [JSON.stringify({ bankroll: 30000, mode: 'auto', stand_at: 5, catch_enabled: true })] });
}
