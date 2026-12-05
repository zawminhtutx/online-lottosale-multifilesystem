import { one } from '../db.js';

export async function currentMinimumBetPercent(tx) {
  const row = await one(tx, "SELECT value FROM settings WHERE key = 'shan_bot_settings'");
  const percent = row ? (JSON.parse(row.value).minimum_bet_percent ?? 10) : 10;
  if (!Number.isInteger(percent) || percent < 1 || percent > 33) throw new Error('Invalid minimum bet percentage');
  return percent;
}
export async function snapshotMinimumBetPercent(tx, turnId) {
  const percent = await currentMinimumBetPercent(tx);
  await tx.execute({ sql: 'INSERT INTO settings(key,value) VALUES (?,?)', args: [`shan_turn_minimum_percent_${turnId}`, String(percent)] });
}
export async function turnMinimumBetPercent(tx, turnId) {
  const row = await one(tx, 'SELECT value FROM settings WHERE key = ?', [`shan_turn_minimum_percent_${turnId}`]);
  const percent = row ? Number(row.value) : 10;
  if (!Number.isInteger(percent) || percent < 1 || percent > 33) throw new Error('Invalid saved minimum bet percentage');
  return percent;
}
