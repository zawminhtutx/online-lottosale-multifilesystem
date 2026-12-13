import { one } from '../db.js';
import { badRequest } from '../errors.js';

// What the admin sets for Big 2, in one settings row (`big2_settings`) the way ရှမ်းကိုးမီး keeps its
// own. Nothing here is per room: a room says what a game at it is played for, and these are the
// limits it has to stay inside, plus the house's cut.
//
//   enabled        the game is offered to players at all;
//   per_card       ကဒ်တစ်ချပ်: the default rate a card left in a loser's hand costs, and the most a
//                  player may set at a table of their own (per_card_max);
//   base_stake     ပွဲဝင်ကြေး: the default entry money a game is played for, and its ceiling;
//   settle_all     ပတ်လှည့်ရှင်း: whether every player settles with every other by default, rather
//                  than the winner alone collecting;
//   fee_percent    what the house takes of a player's winnings;
//   turn_seconds   how long a player has to play or pass before a bot stands in for their seat.
//                  Twenty seconds: long enough to read a hand, short enough that a table is not
//                  held up by somebody who has put their phone down (services/big2-game.js).
export const BIG2_DEFAULTS = Object.freeze({
  enabled: false,
  per_card: 100,
  per_card_max: 10000,
  base_stake: 0,
  base_stake_max: 100000,
  settle_all: false,
  fee_percent: 5,
  turn_seconds: 20,
});

const KEY = 'big2_settings';

const bounds = {
  per_card: [0, 1000000],
  per_card_max: [0, 1000000],
  base_stake: [0, 10000000],
  base_stake_max: [0, 10000000],
  fee_percent: [0, 100],
  turn_seconds: [5, 180],
};

// Reads the settings, filling in anything missing or out of range from the defaults, so that a
// half-written row can never stop the game or hand a player a nonsensical rate.
export async function big2Settings(tx) {
  const row = await one(tx, 'SELECT value FROM settings WHERE key = ?', [KEY]);
  let stored = {};
  try { stored = row ? JSON.parse(row.value) : {}; } catch { stored = {}; }
  const settings = { ...BIG2_DEFAULTS };
  for (const [key, value] of Object.entries(stored)) {
    if (!(key in BIG2_DEFAULTS)) continue;
    if (typeof BIG2_DEFAULTS[key] === 'boolean') {
      settings[key] = value === true || value === 1;
    } else if (Number.isSafeInteger(value) && value >= bounds[key][0] && value <= bounds[key][1]) {
      settings[key] = value;
    }
  }
  // A ceiling below the default would refuse the default itself; keep the pair in step.
  settings.per_card_max = Math.max(settings.per_card_max, settings.per_card);
  settings.base_stake_max = Math.max(settings.base_stake_max, settings.base_stake);
  return settings;
}

export const big2Enabled = async (tx) => (await big2Settings(tx)).enabled;

// Saves what the admin sent, over what is stored: every field is checked, and one bad field is
// refused rather than quietly dropped.
export async function saveBig2Settings(tx, patch) {
  const current = await big2Settings(tx);
  const next = { ...current };
  for (const [key, value] of Object.entries(patch ?? {})) {
    if (!(key in BIG2_DEFAULTS)) throw badRequest(`Unknown Big 2 setting: ${key}`);
    if (typeof BIG2_DEFAULTS[key] === 'boolean') {
      if (typeof value !== 'boolean') throw badRequest(`${key} must be true or false`);
      next[key] = value;
      continue;
    }
    const [low, high] = bounds[key];
    if (!Number.isSafeInteger(value) || value < low || value > high) throw badRequest(`${key} must be between ${low} and ${high}`);
    next[key] = value;
  }
  if (next.per_card > next.per_card_max) throw badRequest('ကဒ်တစ်ချပ် နှုန်းသည် အများဆုံးနှုန်းထက် မကြီးရပါ');
  if (next.base_stake > next.base_stake_max) throw badRequest('ပွဲဝင်ကြေးသည် အများဆုံးပမာဏထက် မကြီးရပါ');
  await tx.execute({
    sql: `INSERT INTO settings(key, value, updated_at) VALUES (?, ?, datetime('now'))
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    args: [KEY, JSON.stringify(next)],
  });
  // Open public lobbies show the upcoming stakes; live games already snapped their own copy.
  await tx.execute({
    sql: `UPDATE big2_rooms SET per_card = ?, base_stake = ?, settle_all = ?
      WHERE kind = 'public' AND status = 'open'`,
    args: [next.per_card, next.base_stake, next.settle_all ? 1 : 0],
  });
  return next;
}

// What a player may open a table for: inside the admin's ceilings, and nothing else.
export async function assertRoomStakes(tx, { perCard, baseStake }) {
  const settings = await big2Settings(tx);
  if (!Number.isSafeInteger(perCard) || perCard < 0 || perCard > settings.per_card_max) {
    throw badRequest(`ကဒ်တစ်ချပ် နှုန်းသည် ၀ မှ ${settings.per_card_max} အတွင်း ဖြစ်ရမည်`);
  }
  if (!Number.isSafeInteger(baseStake) || baseStake < 0 || baseStake > settings.base_stake_max) {
    throw badRequest(`ပွဲဝင်ကြေးသည် ၀ မှ ${settings.base_stake_max} အတွင်း ဖြစ်ရမည်`);
  }
  if (perCard === 0 && baseStake === 0) throw badRequest('ကဒ်တစ်ချပ် နှုန်း (သို့) ပွဲဝင်ကြေး တစ်ခုခု သတ်မှတ်ရမည်');
  return settings;
}
