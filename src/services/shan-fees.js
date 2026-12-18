import { one } from '../db.js';

export const defaultShanFees = Object.freeze({ player_win_fee_percent: 5, banker_profit_fee_percent: 5 });

export async function currentShanFees(tx) {
  const row = await one(tx, `SELECT value FROM settings WHERE key = 'shan_bot_settings'`);
  const settings = row ? JSON.parse(row.value) : {};
  return Object.fromEntries(Object.entries(defaultShanFees).map(([key, fallback]) => {
    const value = settings[key] ?? fallback;
    if (!Number.isInteger(value) || value < 0 || value > 100) throw new Error(`Invalid Shan fee setting: ${key}`);
    return [key, value];
  }));
}

export async function snapshotShanFees(tx, turnId) {
  const fees = await currentShanFees(tx);
  await tx.execute({ sql: 'INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', args: [`shan_turn_fees_${turnId}`, JSON.stringify(fees)] });
  return fees;
}

export async function shanTurnFees(tx, turnId) {
  const row = await one(tx, 'SELECT value FROM settings WHERE key = ?', [`shan_turn_fees_${turnId}`]);
  // Turns already in progress before this feature retain the previous 5% rates.
  return row ? JSON.parse(row.value) : defaultShanFees;
}
