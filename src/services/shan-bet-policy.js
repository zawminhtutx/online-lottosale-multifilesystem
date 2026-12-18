import { one } from '../db.js';

export async function currentMinimumBetPercent(tx) {
  const row = await one(tx, "SELECT value FROM settings WHERE key = 'shan_bot_settings'");
  const percent = row ? (JSON.parse(row.value).minimum_bet_percent ?? 10) : 10;
  if (!Number.isInteger(percent) || percent < 1 || percent > 33) throw new Error('Invalid minimum bet percentage');
  return percent;
}
export async function snapshotMinimumBetPercent(tx, turnId) {
  const percent = await currentMinimumBetPercent(tx);
  await tx.execute({ sql: 'INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', args: [`shan_turn_minimum_percent_${turnId}`, String(percent)] });
}
export async function turnMinimumBetPercent(tx, turnId) {
  const row = await one(tx, 'SELECT value FROM settings WHERE key = ?', [`shan_turn_minimum_percent_${turnId}`]);
  const percent = row ? Number(row.value) : 10;
  if (!Number.isInteger(percent) || percent < 1 || percent > 33) throw new Error('Invalid saved minimum bet percentage');
  return percent;
}

// How long a hand takes bets before the clock acts on it. A player who has not staked by then is
// left out of the deal; a lone player who staked nothing is shown the door (shan-idle-bettors.js).
// The admin sets it on the Game Room page; 30 seconds is what the clock always used.
const DEFAULT_BETTING_SECONDS = 30;
export async function bettingSeconds(tx) {
  const row = await one(tx, "SELECT value FROM settings WHERE key = 'shan_bet_seconds'");
  const seconds = Number(row?.value);
  if (!Number.isSafeInteger(seconds) || seconds < 5 || seconds > 180) return DEFAULT_BETTING_SECONDS;
  return seconds;
}

// Reading a whole-second setting with its own floor and ceiling. Out of range or missing, the
// default stands, so a half-written row can never stop the clock.
const secondsSetting = async (tx, key, fallback, min, max) => {
  const row = await one(tx, 'SELECT value FROM settings WHERE key = ?', [key]);
  const seconds = Number(row?.value);
  return Number.isSafeInteger(seconds) && seconds >= min && seconds <= max ? seconds : fallback;
};

// How long one move may take: a player's draw-or-stand, and the banker's own move once every player
// has finished. It is also how long the next banker's seat is held open for them. Running out hands
// the move to the house — the table is never held up by one chair (shan-local-clock.js).
export const playerTurnSeconds = (tx) => secondsSetting(tx, 'shan_turn_seconds', 30, 5, 120);

// The pause between one hand settling and the next opening: long enough to read the result, short
// enough that the table keeps moving. Two seconds, unless the admin says otherwise.
export const nextHandSeconds = (tx) => secondsSetting(tx, 'shan_next_hand_seconds', 2, 1, 120);
