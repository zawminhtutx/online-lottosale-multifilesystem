import { one } from '../db.js';
import { badRequest } from '../errors.js';

// What the admin sets for ရာရှင်, in one settings row (`russian_settings`) the way both other games
// keep theirs. Nothing here is per room: a room says how a game at it is played, and these are the
// limits it has to stay inside.
//
//   enabled          the game is offered to players at all;
//   mode             how a game is compared by default — 'all_pairs' (everybody with everybody) or
//                    'vs_dealer' (everybody with the dealer only, as ရှမ်းကိုးမီး settles);
//   seats            the default size of a table;
//   arrange_seconds  how long a player has to arrange thirteen cards. Both other games give a
//                    player twenty or thirty seconds to answer; this one asks them to think, so it
//                    is minutes rather than seconds;
//   showdown_seconds how long every hand stays face up before the table is free again;
//   lock_after_seconds  the earliest a ဒိုင် may call the table in a vs_dealer room. Without a floor
//                    a quick dealer locks the table on players who have not finished reading their
//                    own hand, which is the one way this game can be made unfair by design;
//   wheel            whether A-2-3-4-5 is the lowest straight ('low') or sits between K-high and
//                    A-high ('second_highest'). Both are played; it is a house rule;
//
// and what a table is played for — one figure for each of the three hands, and the အဆ a hand worth
// more than a win multiplies it by (services/russian-scoring.js):
//
//   top_rate         points the winner of the three-card hand collects;
//   middle_rate      … of the middle five;
//   bottom_rate      … of the back five, which is usually the dearest of the three;
//   top_trips_times  the အဆ for ထိပ်သုံး — three of a kind in the three-card hand, the only
//                    hand there that is worth more than a win;
//   quads_times      the အဆ for လေးချပ် in either five-card hand;
//   straight_flush_times  the အဆ for စထရိတ်ဖလပ်;
//   fee_percent      what the house takes of what a player won — of winnings and of nothing else, so
//                    a player who broke even is charged nothing. FIVE PER CENT, at every table and
//                    in both ways of settling: ပတ်လည်ရှင်း and ဒိုင်နှင့်သာ alike. The cut is the
//                    house's own, so it is taken from the admin's figure at every table — a player
//                    who opens a table sets what the table is played for, never the house's cut —
//                    and nothing at all is taken unless the house ledger is on to record it
//                    (services/russian-game.js).
//
// THESE FIGURES BELONG TO THE HOUSE'S OWN TABLES (kind='public'). A player opening a table of their
// own sets their own, and everybody who sits down there settles by those — bounded only by the
// ceilings, which are all the admin has to say about a players' table:
//
//   rate_max         the most a player may put on any one of the three hands;
//   times_max        the most a player may set any အဆ to.
export const RUSSIAN_DEFAULTS = Object.freeze({
  enabled: false,
  mode: 'all_pairs',
  seats: 4,
  arrange_seconds: 120,
  showdown_seconds: 20,
  lock_after_seconds: 30,
  wheel: 'second_highest',
  top_rate: 100,
  middle_rate: 100,
  bottom_rate: 200,
  top_trips_times: 3,
  quads_times: 4,
  straight_flush_times: 5,
  fee_percent: 5,
  rate_max: 10000,
  times_max: 20,
});

const KEY = 'russian_settings';

const bounds = {
  seats: [2, 4],
  arrange_seconds: [30, 300],
  showdown_seconds: [5, 120],
  lock_after_seconds: [5, 300],
  top_rate: [0, 10000000],
  middle_rate: [0, 10000000],
  bottom_rate: [0, 10000000],
  top_trips_times: [1, 100],
  quads_times: [1, 100],
  straight_flush_times: [1, 100],
  fee_percent: [0, 100],
  rate_max: [0, 10000000],
  times_max: [1, 100],
};
const choices = {
  mode: ['all_pairs', 'vs_dealer'],
  wheel: ['low', 'second_highest'],
};

// Reads the settings, filling in anything missing or out of range from the defaults, so that a
// half-written row can never stop the game or hand a table a nonsensical window.
export async function russianSettings(tx) {
  const row = await one(tx, 'SELECT value FROM settings WHERE key = ?', [KEY]);
  let stored = {};
  try { stored = row ? JSON.parse(row.value) : {}; } catch { stored = {}; }
  const settings = { ...RUSSIAN_DEFAULTS };
  for (const [key, value] of Object.entries(stored)) {
    if (!(key in RUSSIAN_DEFAULTS)) continue;
    if (typeof RUSSIAN_DEFAULTS[key] === 'boolean') settings[key] = value === true || value === 1;
    else if (choices[key]) { if (choices[key].includes(value)) settings[key] = value; }
    else if (Number.isSafeInteger(value) && value >= bounds[key][0] && value <= bounds[key][1]) settings[key] = value;
  }
  // The window a dealer has to wait out can never be longer than the window itself, or the button
  // would only ever light up after the table had already locked itself.
  settings.lock_after_seconds = Math.min(settings.lock_after_seconds, settings.arrange_seconds);
  // A ceiling below the house's own figure would refuse a players' table the house plays itself, so
  // each pair is kept in step — as ဘစ်ဂျူး's own settings keep theirs (services/big2-settings.js).
  settings.rate_max = Math.max(settings.rate_max, settings.top_rate, settings.middle_rate, settings.bottom_rate);
  settings.times_max = Math.max(settings.times_max, settings.top_trips_times, settings.quads_times,
    settings.straight_flush_times);
  return settings;
}

export async function russianEnabled(tx) {
  return (await russianSettings(tx)).enabled;
}

// The rule switches a game is dealt under, copied onto the game row so that changing a setting
// cannot change a game already being played (services/russian-game.js).
export const russianRules = (settings) => ({ wheel: settings.wheel, suit_tiebreak: true });

/// What a table is played for, in the shape the scoring module wants it
/// (services/russian-scoring.js). Takes a room row, a game row or a settings object alike.
export const russianRates = (row) => ({
  top: Number(row.top_rate ?? 0),
  middle: Number(row.middle_rate ?? 0),
  bottom: Number(row.bottom_rate ?? 0),
});

export const russianTimes = (row) => ({
  top_trips: Number(row.top_trips_times ?? 1),
  quads: Number(row.quads_times ?? 1),
  straight_flush: Number(row.straight_flush_times ?? 1),
});

/// Refuses a players' own table that asks for more than the admin allows. The house's own tables are
/// the admin's and are not held to the ceilings — the ceilings exist to bound what a PLAYER may set
/// on a table of their own (services/russian-rooms.js).
export async function assertRussianStakes(tx, { rates, times }) {
  const settings = await russianSettings(tx);
  for (const [tier, label] of [['top', 'အပော်'], ['middle', 'အလယ်'], ['bottom', 'အောက်']]) {
    const value = Number(rates?.[tier] ?? 0);
    if (!Number.isSafeInteger(value) || value < 0) throw badRequest(`${label}ဖဲ နှုန်း မမှန်ပာ`);
    if (value > settings.rate_max) {
      throw badRequest(`${label}ဖဲ နှုန်း အများဆုံး ${settings.rate_max} point ဖြစ်ရမည်`);
    }
  }
  for (const [key, label] of [['top_trips', 'ထိပ်သုံး'], ['quads', 'လေးချပ်'], ['straight_flush', 'စထရိတ်ဖလပ်']]) {
    const value = Number(times?.[key] ?? 1);
    if (!Number.isSafeInteger(value) || value < 1) throw badRequest(`${label} အဆ မမှန်ပာ`);
    if (value > settings.times_max) throw badRequest(`${label} အဆ အများဆုံး ${settings.times_max} ဆ ဖြစ်ရမည်`);
  }
  return settings;
}

export async function saveRussianSettings(tx, patch) {
  const current = await russianSettings(tx);
  const next = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    if (!(key in RUSSIAN_DEFAULTS)) throw badRequest(`Unknown setting: ${key}`);
    if (typeof RUSSIAN_DEFAULTS[key] === 'boolean') {
      if (typeof value !== 'boolean') throw badRequest(`${key} must be true or false`);
      next[key] = value;
    } else if (choices[key]) {
      if (!choices[key].includes(value)) throw badRequest(`${key} must be one of ${choices[key].join(', ')}`);
      next[key] = value;
    } else {
      if (!Number.isSafeInteger(value) || value < bounds[key][0] || value > bounds[key][1]) {
        throw badRequest(`${key} must be between ${bounds[key][0]} and ${bounds[key][1]}`);
      }
      next[key] = value;
    }
  }
  await tx.execute({
    sql: `INSERT INTO settings(key, value, updated_at) VALUES (?, ?, datetime('now'))
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    args: [KEY, JSON.stringify(next)],
  });
  return russianSettings(tx);
}

// The defaults a player is offered when they open a table of their own, and the limits they have to
// stay inside: the app asks for this before it shows the form.
export async function russianRoomTerms(tx) {
  const settings = await russianSettings(tx);
  return {
    mode: settings.mode,
    seats: settings.seats,
    arrange_seconds: settings.arrange_seconds,
    showdown_seconds: settings.showdown_seconds,
    lock_after_seconds: settings.lock_after_seconds,
    wheel: settings.wheel,
    arrange_seconds_min: bounds.arrange_seconds[0],
    arrange_seconds_max: bounds.arrange_seconds[1],
    // What a player's own table starts from, and what it may not pass. The figures are a starting
    // point only: a players' table settles by whatever the player who opened it set.
    top_rate: settings.top_rate,
    middle_rate: settings.middle_rate,
    bottom_rate: settings.bottom_rate,
    top_trips_times: settings.top_trips_times,
    quads_times: settings.quads_times,
    straight_flush_times: settings.straight_flush_times,
    rate_max: settings.rate_max,
    times_max: settings.times_max,
    min_players: 2,
    max_players: 4,
  };
}
