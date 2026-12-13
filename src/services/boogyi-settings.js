import { one } from '../db.js';
import { badRequest } from '../errors.js';

export const BOOGYI_DEFAULTS = Object.freeze({
  enabled: true,
  seats: 6,
  bet_min: 100,
  bet_max: 10000,
  arrange_seconds: 30,
  banker_ask_seconds: 15,
  betting_seconds: 20,
  showdown_seconds: 8,
  // House cut of a seat's winnings (admin-only). Applied only when delta > 0.
  fee_percent: 5,
  // လျော်ငွေ အဆ — admin-editable; snapshotted onto each game when it starts.
  suit_or_pair_times: 2,   // အပွင့်တူ အပေါ်၂ / ကပ်
  suited_five_times: 5,    // အပွင့်တူ အပေါ်၂ + အောက်၃
  bu_lay_times: 3,         // ဘူးလေး
  boogyi_times: 5,         // ဘူကြီး
});

const KEY = 'boogyi_settings';

const bounds = {
  seats: [2, 6],
  bet_min: [0, 10000000],
  bet_max: [0, 10000000],
  arrange_seconds: [10, 120],
  banker_ask_seconds: [5, 60],
  betting_seconds: [5, 60],
  showdown_seconds: [3, 30],
  fee_percent: [0, 100],
  suit_or_pair_times: [1, 20],
  suited_five_times: [1, 20],
  bu_lay_times: [1, 20],
  boogyi_times: [1, 20],
};

/** House cut of positive winnings — same arithmetic as Big 2 / ရာရှင်. */
export function boogyiHouseFee(delta, feePercent = BOOGYI_DEFAULTS.fee_percent) {
  if (!Number.isSafeInteger(delta) || delta <= 0) return 0;
  if (!Number.isInteger(feePercent) || feePercent < 0 || feePercent > 100) return 0;
  return Number((BigInt(delta) * BigInt(feePercent)) / 100n);
}

export function boogyiPayoutRates(settings = BOOGYI_DEFAULTS) {
  return {
    suit_or_pair_times: settings.suit_or_pair_times,
    suited_five_times: settings.suited_five_times,
    bu_lay_times: settings.bu_lay_times,
    boogyi_times: settings.boogyi_times,
  };
}

export function maxBoogyiMultiplier(rates = BOOGYI_DEFAULTS) {
  const r = boogyiPayoutRates(rates);
  return Math.max(r.suit_or_pair_times, r.suited_five_times, r.bu_lay_times, r.boogyi_times);
}

const roomRatesKey = (roomId) => `boogyi_room_rates:${roomId}`;

export function assertBoogyiPayoutRates(raw) {
  const rates = {};
  for (const key of Object.keys(boogyiPayoutRates())) {
    const value = raw?.[key];
    const [low, high] = bounds[key];
    if (!Number.isSafeInteger(value) || value < low || value > high) {
      throw badRequest(`${key} must be between ${low} and ${high}`);
    }
    rates[key] = value;
  }
  return rates;
}

export async function boogyiRoomRates(tx, roomId) {
  const row = await one(tx, 'SELECT value FROM settings WHERE key = ?', [roomRatesKey(roomId)]);
  if (!row) return null;
  try { return assertBoogyiPayoutRates(JSON.parse(row.value)); } catch { return null; }
}

export async function saveBoogyiRoomRates(tx, roomId, rates) {
  const next = assertBoogyiPayoutRates(rates);
  await tx.execute({
    sql: `INSERT INTO settings(key, value, updated_at) VALUES (?, ?, datetime('now'))
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    args: [roomRatesKey(roomId), JSON.stringify(next)],
  });
  return next;
}

export async function ratesForBoogyiRoom(tx, roomId) {
  const room = await one(tx, 'SELECT kind FROM boogyi_rooms WHERE id = ?', [roomId]);
  if (room?.kind === 'private') {
    const own = await boogyiRoomRates(tx, roomId);
    if (own) return own;
  }
  return boogyiPayoutRates(await boogyiSettings(tx));
}

export async function boogyiSettings(tx) {
  const row = await one(tx, 'SELECT value FROM settings WHERE key = ?', [KEY]);
  let stored = {};
  try { stored = row ? JSON.parse(row.value) : {}; } catch { stored = {}; }
  const settings = { ...BOOGYI_DEFAULTS };
  for (const [key, value] of Object.entries(stored)) {
    if (!(key in BOOGYI_DEFAULTS)) continue;
    if (typeof BOOGYI_DEFAULTS[key] === 'boolean') {
      settings[key] = value === true || value === 1;
    } else if (Number.isSafeInteger(value) && value >= bounds[key][0] && value <= bounds[key][1]) {
      settings[key] = value;
    }
  }
  settings.bet_max = Math.max(settings.bet_max, settings.bet_min);
  return settings;
}

export const boogyiEnabled = async (tx) => (await boogyiSettings(tx)).enabled;

export async function saveBoogyiSettings(tx, patch) {
  const current = await boogyiSettings(tx);
  const next = { ...current };
  for (const [key, value] of Object.entries(patch ?? {})) {
    if (!(key in BOOGYI_DEFAULTS)) throw badRequest(`Unknown ဘူကြီး setting: ${key}`);
    if (typeof BOOGYI_DEFAULTS[key] === 'boolean') {
      if (typeof value !== 'boolean') throw badRequest(`${key} must be true or false`);
      next[key] = value;
      continue;
    }
    const [low, high] = bounds[key];
    if (!Number.isSafeInteger(value) || value < low || value > high) {
      throw badRequest(`${key} must be between ${low} and ${high}`);
    }
    next[key] = value;
  }
  if (next.bet_min > next.bet_max) throw badRequest('လောင်းငွေ အနည်းဆုံးသည် အများဆုံးထက် မကြီးရပါ');
  await tx.execute({
    sql: `INSERT INTO settings(key, value, updated_at) VALUES (?, ?, datetime('now'))
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    args: [KEY, JSON.stringify(next)],
  });
  // Open public lobbies show the upcoming bet range; live games already snapped their own copy.
  // Payout အဆ for public tables is read from settings at the next deal (not stored per room).
  await tx.execute({
    sql: `UPDATE boogyi_rooms SET bet_min = ?, bet_max = ?
      WHERE kind = 'public' AND status = 'open'`,
    args: [next.bet_min, next.bet_max],
  });
  return next;
}

export async function assertBetRange(tx, bet) {
  const settings = await boogyiSettings(tx);
  if (!Number.isSafeInteger(bet) || bet < settings.bet_min || bet > settings.bet_max) {
    throw badRequest(`လောင်းငွေသည် ${settings.bet_min} မှ ${settings.bet_max} အတွင်း ဖြစ်ရမည်`);
  }
  return settings;
}
