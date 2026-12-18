import { one } from '../db.js';
import { badRequest } from '../errors.js';

// Public-table လျော်ငွေ အဆ for ရှမ်းကိုးမီး — admin-editable in shan_bot_settings.
// Private rooms may override per table (settings key shan_room_rates:{id}); snapshotted per
// banker turn so a mid-turn edit cannot change hands already in play.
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

const roomRatesKey = (roomId) => `shan_room_rates:${roomId}`;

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

export function assertShanRates(raw) {
  for (const key of Object.keys(defaultShanRates)) {
    const value = raw?.[key];
    const [low, high] = SHAN_RATE_BOUNDS[key];
    if (!Number.isSafeInteger(value) || value < low || value > high) {
      throw badRequest(`${key} must be between ${low} and ${high}`);
    }
  }
  return normalizeShanRates(raw);
}

export async function currentShanRates(tx) {
  const row = await one(tx, `SELECT value FROM settings WHERE key = 'shan_bot_settings'`);
  const settings = row ? JSON.parse(row.value) : {};
  return normalizeShanRates(settings);
}

export async function shanRoomRates(tx, roomId) {
  const row = await one(tx, 'SELECT value FROM settings WHERE key = ?', [roomRatesKey(roomId)]);
  if (!row) return null;
  try { return normalizeShanRates(JSON.parse(row.value)); } catch { return null; }
}

export async function saveShanRoomRates(tx, roomId, rates) {
  const next = assertShanRates(rates);
  await tx.execute({
    sql: `INSERT INTO settings(key, value, updated_at) VALUES (?, ?, datetime('now'))
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    args: [roomRatesKey(roomId), JSON.stringify(next)],
  });
  return next;
}

/** House rates for public tables; private rooms use their own when set. */
export async function ratesForShanRoom(tx, roomId) {
  const room = await one(tx, 'SELECT kind FROM shan_rooms WHERE id = ?', [roomId]);
  if (room?.kind === 'private') {
    const own = await shanRoomRates(tx, roomId);
    if (own) return own;
  }
  return currentShanRates(tx);
}

export async function snapshotShanRates(tx, turnId, roomId = null) {
  const rates = roomId != null ? await ratesForShanRoom(tx, roomId) : await currentShanRates(tx);
  await tx.execute({
    sql: 'INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    args: [`shan_turn_rates_${turnId}`, JSON.stringify(rates)],
  });
  return rates;
}

export async function shanTurnRates(tx, turnId) {
  const row = await one(tx, 'SELECT value FROM settings WHERE key = ?', [`shan_turn_rates_${turnId}`]);
  return row ? normalizeShanRates(JSON.parse(row.value)) : defaultShanRates;
}
