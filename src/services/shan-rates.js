import { one } from '../db.js';

// Public-table လျော်ငွေ အဆ for ရှမ်းကိုးမီး — admin-editable in shan_bot_settings.
// Snapshotted per banker turn so a mid-turn edit cannot change hands already in play.
export const defaultShanRates = Object.freeze({
  pair_times: 2,         // အရောင်တူ ၂ / ကပ် / သုံးချပ်ထဲကပ်
  three_suit_times: 3,   // အရောင်တူ သုံးချပ်
  trips_times: 5,        // ၃လုံးတူ
});

export const SHAN_RATE_BOUNDS = Object.freeze({
  pair_times: [1, 20],
  three_suit_times: [1, 20],
  trips_times: [1, 20],
});

export function normalizeShanRates(raw = {}) {
  const rates = { ...defaultShanRates };
  for (const key of Object.keys(defaultShanRates)) {
    const value = raw[key];
    const [low, high] = SHAN_RATE_BOUNDS[key];
    if (Number.isSafeInteger(value) && value >= low && value <= high) rates[key] = value;
  }
  return rates;
}

export function maxShanMultiplier(rates = defaultShanRates) {
  const normalized = normalizeShanRates(rates);
  return Math.max(normalized.pair_times, normalized.three_suit_times, normalized.trips_times);
}

export async function currentShanRates(tx) {
  const row = await one(tx, `SELECT value FROM settings WHERE key = 'shan_bot_settings'`);
  const settings = row ? JSON.parse(row.value) : {};
  return normalizeShanRates(settings);
}

export async function snapshotShanRates(tx, turnId) {
  const rates = await currentShanRates(tx);
  await tx.execute({
    sql: 'INSERT INTO settings(key, value) VALUES (?, ?)',
    args: [`shan_turn_rates_${turnId}`, JSON.stringify(rates)],
  });
  return rates;
}

export async function shanTurnRates(tx, turnId) {
  const row = await one(tx, 'SELECT value FROM settings WHERE key = ?', [`shan_turn_rates_${turnId}`]);
  return row ? normalizeShanRates(JSON.parse(row.value)) : defaultShanRates;
}
