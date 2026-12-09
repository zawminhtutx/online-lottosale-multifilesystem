# ရာရှင် (Russian / 13-card poker) — architecture and build plan

> Multi-game expansion: see [ပိုကာ / Myanmar 13-Card Rummy plan](myanmar-rummy-plan.md). That
> document adds a separate turn-based game alongside ရာရှင်; this document remains the Russian plan.

The house's **third** game, after ရှမ်းကိုးမီး (`docs/shan-rules.md`) and ဘစ်ဂျူး (`docs/big2-rules.md`).
Like Big 2 it is its own game and shares no game code with either of them: it shares only the **game
point wallet** a player buys points into (`docs/game-point-cards.md`) and the **house ledger** the
fee is recorded in (`src/services/shan-house-wallet.js`).

Every rule, the deal, the validation and the scoring are the **server's**. The Flutter app draws the
felt, lets a player arrange thirteen cards, and submits them; it decides nothing.

## 0. The one fact that decides the architecture

Both existing games are **turn-by-turn**: a move, then the next seat, then the next, with a window
on each. ရာရှင် is not. A game is

> one deal → **every player arranges at the same time** → one lock → one comparison → settled.

That is **one meaningful write per player per game**, plus one settlement. Not a tick-rate game, not
a turn queue, no interleaving. Everything below follows from it — the transport, the state machine,
the timers and the cheat surface are all simpler than Big 2's, not harder.

---

## 1. Tech stack

### Recommendation: add nothing. Build it on what this repo already runs.

| Layer | Already here | Verdict for ရာရှင် |
| --- | --- | --- |
| Server | **Node 22** (`type: module`), **Express 5**, ESM, `zod` validation, `requireRole` JWT auth | Use as is |
| Database | **libSQL / SQLite** (`@libsql/client`, Turso in production) via `src/db.js`, `withTransaction` | Use as is |
| Active game state | one row per game, `private_state` **JSON column**, never served raw | Use as is |
| Real-time | **WebSocket already attached** at `/ws` (`src/live.js`) — change *notices* only (`broadcast`, `notifyUsers`); clients re-fetch over REST | Use as is, plus one new notice type |
| Timers | deadline in ms in the payload + `server_now_ms`; enforced lazily on read **and** by a background worker (`src/services/shan-local-clock.js`) | Use as is |
| Money | `game_point_wallets` / `game_point_transactions`, `applyGamePoints`, hold-the-worst-case up front, idempotent `request_id` | Use as is |
| Mobile | **Flutter** (`online-mobile`), polling `Api.instance.get`, landscape table, Burmese UI, `SoundService` | Use as is |
| Admin | Flutter admin app (`online-admin-mobile/lib/screens/big2_screen.dart` is the template) | Copy the pattern |
| Tests | `node --test test/*.test.js`; pure rule modules tested with no database | Use as is |

### Why not the stack the brief suggests

**Go instead of Node.** There is nothing to gain. The hot path is one `POST /arrange` per player per
game and one settlement transaction; the heaviest computation in the whole game is the bot's
arranger, measured below at **~80 ms**, and that runs at most three times per game. A second
language would double the deployment, the auth, the wallet code and the test harness to make a
number that is already fast slightly faster.

**Redis for active game state.** This is the one to refuse firmly. Money moves inside a libSQL
*write transaction* (`withTransaction`): the deal that holds a player's points and the settlement
that pays them out are the same transaction as the state change that caused them. Put the game state
in Redis and that stops being true — you get a game whose authoritative hand lives in one store and
whose payout lives in another, with no transaction spanning the two, and the first crash between
them is a player paid for a hand the server no longer agrees they held. The existing
`private_state` JSON column already gives single-row atomic state. Keep it.

**Socket.io.** `ws` is already a dependency and already authenticated with the same JWT
(`src/live.js`). Socket.io's value is reconnection and fallback transport, and this design does not
depend on the socket at all — it is a *nudge* to re-read, never the carrier of game state (§4.5).

**When to revisit all three.** Honestly: around **200+ concurrent tables**, or if you later add a
game with sub-second turn action, or when a single libSQL writer becomes the bottleneck (you will
see it as write-transaction wait time, not as CPU). None of those is true today, and none of them is
made easier by paying the cost now.

### The one thing worth adding

Nothing new to `package.json`. The work is all new modules in the existing shape.

---

## 2. Server-authoritative state machine

### 2.1 The requested states, mapped onto what is actually persisted

The brief asks for `WAITING → DEALING → ARRANGING → DEALER_LOCKED → SHOWDOWN → SCORING`. Two of
those should not be rows in a status column, and saying why is half the design:

| Brief | Where it really lives | Why |
| --- | --- | --- |
| `WAITING` | **the room**, with no game row at all (`russian_rooms.status='open'`, no live game) | A table waiting for players is not a game. Big 2 does the same: `room.playing` is false and there is no `big2_games` row |
| `DEALING` | **inside one write transaction** — no persisted state | The shuffle, the 13×N deal and the wallet holds all commit together or not at all. A persisted `DEALING` state is a state you can crash in and have to recover from, for no benefit |
| `ARRANGING` | `russian_games.status = 'arranging'` | Real, and the only state a player can act in |
| `DEALER_LOCKED` | **the transition itself**, recorded as `locked_at`, `locked_by`, `lock_reason` | Better as audit data than as a status: it answers *who* locked the table and *why*, which a status cannot. ဒိုင်ဖမ်းခြင်း is an event, not a phase |
| `SHOWDOWN` | `russian_games.status = 'showdown'` with `showdown_until_ms` | Real: a server-stamped window in which every client reveals the same hands at the same time, and in which the room refuses to deal the next game |
| `SCORING` | **inside the lock transaction** — no persisted state | Scoring must be computed exactly once, from state that cannot change under it. Doing it anywhere but inside the lock transaction invites two clients scoring the same game twice |

So the persisted machine is three states:

```
                       ┌──────────── POST /rooms/:id/start ────────────┐
                       │  (one tx: shuffle → deal 13×N → hold points)  │
   room open, no game ─┘                                               ▼
   (WAITING)                                              status = 'arranging'
                                                          arrange_deadline_ms set
                                                                       │
                              the lock transaction, triggered by ONE of:
                              · every seat submitted            (lock_reason='all_submitted')
                              · the dealer locks  ဒိုင်ဖမ်း      (lock_reason='dealer')
                              · arrange_deadline_ms passed      (lock_reason='timeout')
                                                                       │
                              inside that ONE transaction:
                              1. refuse all further /arrange (status is checked under the tx)
                              2. any seat with no complete arrangement → bot auto-arranges it
                              3. read each arrangement: foul? natural?
                              4. score the pairwise matrix
                              5. move every wallet, take the house fee
                              6. persist seats + pairs + result
                                                                       ▼
                                                          status = 'showdown'
                                                          showdown_until_ms = now + 12s
                                                          (hands now visible to everybody)
                                                                       │
                                     showdown_until_ms passes (next read, or the worker)
                                                                       ▼
                                                          status = 'settled'
                                                          the table is free for the next game
```

**The money moves at the lock, not at the showdown.** The showdown is a *display* window over an
already-settled game. This is deliberate: a reveal window with the money still outstanding is a
window you can crash in, and it buys nothing a player can see.

### 2.2 The deal transaction (`startRussianGame`)

Modelled directly on `startBig2Game` in `src/services/big2-game.js`:

1. Load the room `FOR` this transaction; refuse if closed, if a game is live
   (`russian_one_game_per_room` partial unique index makes this a database guarantee, not a hope),
   if fewer than 2 seated, or if the caller is not entitled to start (owner of a private table;
   anybody seated at a public one).
2. Read the admin settings and **copy the terms onto the game row** — `unit_value`, `fee_percent`,
   `mode`, and `rules_json` (the rule switches: wheel straight, naturals on, scoop units, home-run
   multiplier, foul units). Big 2 does this for `per_card`/`base_stake`; the reason is the same: the
   admin changing a setting must never change a game already being played.
3. `maximumLoss()` → the worst this game can cost one seat. Check every human seat has it; fund the
   house's bots from the house wallet; `applyGamePoints(tx, player, -hold, 'bet', …)` for each.
4. Shuffle with `randomInt` from `node:crypto` (as `big2-cards.js` does — never `Math.random`), deal
   13 each, write `private_state`, insert one `russian_game_seats` row per seat with `reserved`.
5. Set `arrange_deadline_ms = Date.now() + arrange_seconds * 1000`.

### 2.3 What a client is allowed to see — the redaction rule

One function, `publicRussianGame(state, game, userId)`, exactly as `publicGame` does for Big 2. It
is the **only** way game state reaches a socket, and `private_state` is never serialised to a client.

| During `arranging` | During `showdown` / `settled` |
| --- | --- |
| **your own 13 cards** | everybody's 13, split into their three tiers |
| **your own draft arrangement** (so a reconnect restores it) | every tier's evaluated category and label |
| your own foul/natural verdict | every foul and natural |
| per opponent: `{ user_id, seat, submitted: bool, auto_arranged: bool, bot: bool }` **and nothing else** | the full pairwise matrix and every seat's units, delta and fee |

Three leaks to close that are easy to miss:

- **`GET /games/:id/result` must refuse a game that is not past its lock.** Otherwise it is a free
  look at the table. Guard on `status IN ('showdown','settled')`.
- **No opponent card counts, no tier sizes, no "they have a flush somewhere" hints** during
  arranging. The payload above has no field that could carry one.
- **Never echo an opponent's draft**, not even its length.

### 2.4 Cheating, and what actually stops it

| Attack | What stops it |
| --- | --- |
| Submit cards you were not dealt | `/arrange` checks the submitted 13 are a **permutation of this seat's dealt hand** — same multiset, no duplicates, nothing added. This is the single most important check in the game |
| Submit a 4/5/4 split, or 13 cards with a repeat | shape check: exactly 3 + 5 + 5, all distinct, all from the hand |
| Rearrange after the lock | the lock sets `status` inside a write transaction; `/arrange` loads the game `WHERE status = 'arranging'` in *its* transaction and 404s otherwise. There is no window between the two — this is why locking must be a transaction and not a worker flag |
| Replay a submit to undo a lock | same check; also the response carries the server's state, so the client cannot disagree usefully |
| Predict the deal | `node:crypto` `randomInt` Fisher-Yates. The deck is never stored anywhere but `private_state` |
| Read another seat's hand | §2.3 |
| Stall the table forever | `arrange_deadline_ms` + the lazy sweep and the worker (§2.5) |
| Pay for a hand you cannot afford | the worst-case hold at deal time; `applyGamePoints` refuses a balance that would go negative at the SQL level |
| Settle twice | the lock transaction moves `status` off `'arranging'`; a second lock finds nothing to lock. The settlement is keyed off the game row, and the house fee uses a deterministic `request_id` (`russian_game_fee_<gameId>_user_<userId>`) as Big 2's does |

### 2.5 Timeouts, absent players, and recovery

Two mechanisms, both idempotent, exactly as the existing games do it:

1. **Lazy, on read.** `GET /rooms/:id/table` calls `lockRussianIfDue(tx, gameId)` before it answers.
   Any player's app looking at the table moves it on, so a table with one phone awake on it still
   finishes. This is `advanceBig2IfIdle`'s role in `src/routes/big2.js`.
2. **A background worker.** The same shape as `startOnlineBotClock` in `src/server.js`: every few
   seconds, find games past `arrange_deadline_ms` and lock them, and games past
   `showdown_until_ms` and settle them. This is what finishes a table **everybody** has walked away
   from — the case the lazy sweep cannot cover.

**A seat that never submits** is auto-arranged by the bot (§3.6), not fouled. That matches the house's
existing stance — in Big 2 a bot stands in for an absent seat and plays its hand *as its own*
(`standInForBig2Seat`) — and it keeps ဖဲပျက် meaning "you arranged badly", which is the rule the
players know, instead of "your phone lost signal". Make it a setting, `timeout_policy`, defaulting to
`auto_arrange`, so you can change your mind without a migration.

**Reconnection needs no special path at all**, which is the quiet reward for server-authority: the
draft arrangement lives on the server, so an app that dies mid-arrange re-reads
`game.my_draft` and puts the cards back where the player left them. Nothing to resynchronise,
nothing to replay.

---

## 3. Core server modules and data structures

### 3.1 The modules, and what each one owns

Mirroring Big 2's split, which keeps every rule testable without a database:

| File | Owns | Database? |
| --- | --- | --- |
| `src/services/russian-cards.js` | the deck, the crypto shuffle, dealing 13×N, `cardValue` | **no** |
| `src/services/russian-hands.js` | the **evaluators**: 3-card, 5-card, cross-tier comparison, the foul check, the naturals | **no** |
| `src/services/russian-scoring.js` | the **payout matrix**: per-tier rates, the အဆ, foul penalties, `russianMaximumLoss`, the house fee | **no** |
| `src/services/russian-settings.js` | the admin's one settings row, defaults and bounds | reads |
| `src/services/russian-rooms.js` | tables: create, join, leave, close, the lobby | yes |
| `src/services/russian-game.js` | the lifecycle: deal → arrange → lock → score → settle; `publicRussianGame` | yes |
| `src/services/russian-bot.js` | the bot accounts, the arranger, house funding | yes |
| `src/routes/russian.js` | HTTP, `zod` schemas, the admin/player split | yes |
| `db/migrations/043_russian.sql` | the game's schema; bumps `schema_version` to 43 | — |
| `db/migrations/044_russian_stakes.sql` | what a table is played for and what a game did; bumps it to 44 | — |
| `docs/russian-rules.md` | the rules as the players are told them (write it *with* the code, as `big2-rules.md` was) | — |

The first three have **no database import at all**. That is what makes `test/russian-hands.test.js`
and `test/russian-scoring.test.js` possible, and those two files are where the real risk of this
game lives.

### 3.2 Schema sketch (`db/migrations/043_russian.sql`)

```sql
CREATE TABLE IF NOT EXISTS russian_rooms (
  id INTEGER PRIMARY KEY,
  owner_id INTEGER NOT NULL REFERENCES users(id),
  name TEXT,
  kind TEXT NOT NULL DEFAULT 'private' CHECK(kind IN ('private','public')),
  -- all_pairs: everybody compares with everybody (classic Chinese poker)
  -- vs_dealer: every player compares with the dealer only, as ရှမ်းကိုးမီး does
  mode TEXT NOT NULL DEFAULT 'all_pairs' CHECK(mode IN ('all_pairs','vs_dealer')),
  seats INTEGER NOT NULL DEFAULT 4 CHECK(seats BETWEEN 2 AND 4),
  unit_value INTEGER NOT NULL CHECK(unit_value >= 0),   -- points one unit is worth
  arrange_seconds INTEGER NOT NULL DEFAULT 120 CHECK(arrange_seconds BETWEEN 30 AND 300),
  naturals INTEGER NOT NULL DEFAULT 1 CHECK(naturals IN (0,1)),
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','closed')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  closed_at TEXT
);
CREATE INDEX IF NOT EXISTS russian_rooms_open ON russian_rooms(status, kind);

CREATE TABLE IF NOT EXISTS russian_room_members (
  room_id INTEGER NOT NULL REFERENCES russian_rooms(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  joined_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (room_id, user_id)
);

CREATE TABLE IF NOT EXISTS russian_games (
  id INTEGER PRIMARY KEY,
  room_id INTEGER NOT NULL REFERENCES russian_rooms(id),
  status TEXT NOT NULL DEFAULT 'arranging' CHECK(status IN ('arranging','showdown','settled')),
  -- the terms, copied from the room when the cards came out: changing the room
  -- afterwards cannot change a game already being played
  mode TEXT NOT NULL CHECK(mode IN ('all_pairs','vs_dealer')),
  dealer_user_id INTEGER REFERENCES users(id),      -- vs_dealer rooms only
  unit_value INTEGER NOT NULL CHECK(unit_value >= 0),
  fee_percent INTEGER NOT NULL CHECK(fee_percent BETWEEN 0 AND 100),
  rules_json TEXT NOT NULL,                          -- wheel, scoop_units, home_run_times, …
  private_state TEXT NOT NULL,                       -- never served as it stands
  arrange_deadline_ms INTEGER NOT NULL,
  locked_at TEXT,
  locked_by INTEGER REFERENCES users(id),            -- who caught the table (ဒိုင်ဖမ်း)
  lock_reason TEXT CHECK(lock_reason IN ('dealer','all_submitted','timeout')),
  showdown_until_ms INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  settled_at TEXT
);
-- one live game per table, enforced by the database rather than by a check in code
CREATE UNIQUE INDEX IF NOT EXISTS russian_one_game_per_room
  ON russian_games(room_id) WHERE status IN ('arranging','showdown');

CREATE TABLE IF NOT EXISTS russian_game_seats (
  game_id INTEGER NOT NULL REFERENCES russian_games(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  seat INTEGER NOT NULL CHECK(seat BETWEEN 0 AND 3),
  reserved INTEGER NOT NULL CHECK(reserved >= 0),     -- the hold taken at the deal
  -- the arrangement as it stood at the lock, for an audit that cannot be argued with
  top_json TEXT, middle_json TEXT, bottom_json TEXT,
  submitted_at TEXT,
  auto_arranged INTEGER NOT NULL DEFAULT 0 CHECK(auto_arranged IN (0,1)),
  fouled INTEGER CHECK(fouled IN (0,1)),
  natural_kind TEXT,                                  -- 'dragon' | 'six_pairs' | … | NULL
  units INTEGER, delta INTEGER, fee INTEGER,
  PRIMARY KEY (game_id, user_id)
);

-- Why a player paid what they paid, pair by pair. In a money game "show me" has to have an answer,
-- and recomputing a settlement months later from the cards is not an answer.
CREATE TABLE IF NOT EXISTS russian_game_pairs (
  game_id INTEGER NOT NULL REFERENCES russian_games(id),
  a_user_id INTEGER NOT NULL REFERENCES users(id),
  b_user_id INTEGER NOT NULL REFERENCES users(id),
  top INTEGER NOT NULL CHECK(top BETWEEN -1 AND 1),    -- +1 a wins the tier, -1 b, 0 tie
  middle INTEGER NOT NULL CHECK(middle BETWEEN -1 AND 1),
  bottom INTEGER NOT NULL CHECK(bottom BETWEEN -1 AND 1),
  reason TEXT NOT NULL CHECK(reason IN ('tiers','scoop','foul','natural')),
  units INTEGER NOT NULL,                              -- a's units from b; b's row is the negation
  PRIMARY KEY (game_id, a_user_id, b_user_id)
);

UPDATE settings SET value = 43 WHERE key = 'schema_version';
```

### 3.3 `private_state`

```js
{
  order: [7, 8, 12],                 // user ids in seat order
  hands: { 7: [ {rank:'A',suit:'spades'}, …13 ], 8: […], 12: […] },
  drafts: {                          // what each seat has arranged so far
    7:  { top: [...], middle: [...], bottom: [...], submitted: true,  at: 1765199901000 },
    8:  { top: [],    middle: [...], bottom: [],    submitted: false, at: 1765199940000 },
    12: null
  },
  arrangeMs: 120000,                 // the window this game was dealt with
  botFor: [12]                       // seats the bot arranged for
}
```

A card is `{ rank, suit }` with `rank ∈ '2'…'10','J','Q','K','A'` and
`suit ∈ 'diamonds','clubs','hearts','spades'` — **the same JSON shape both existing games use**, so
the Flutter card widgets need no new parsing. Note the rank order differs from Big 2's (there the
`2` is high); keep ရာရှင်'s own `RANKS` array in `russian-cards.js` and never import Big 2's.

### 3.4 The evaluators (`russian-hands.js`)

One shared category ladder for **both** tier sizes, which is what makes the foul check possible:

```js
export const CATEGORIES = [
  'high_card', 'pair', 'two_pair', 'trips',      // 0 1 2 3
  'straight', 'flush', 'full_house', 'quads', 'straight_flush',   // 4 5 6 7 8
];

// 3 or 5 cards in, one comparable value out.
//   { size: 3|5, category: 'pair', index: 1, key: [1, 11, 5], label: 'K ကပ်' }
// `key` is [categoryIndex, …deciding ranks, …kickers], highest first, so comparison is
// element-wise and nothing else needs to know the rules.
export function evaluateTier(cards) { … }

// -1 | 0 | 1. Compares element-wise only as far as the SHORTER key.
export function compareTiers(a, b) { … }
```

Three rules that have to be written down before anybody codes them:

1. **The top hand has no straights and no flushes.** Three cards can only be `high_card`, `pair` or
   `trips`. `evaluateTier` must *refuse* to report a 3-card straight or flush — not merely rank it
   low — or the foul check will compare a phantom category against the middle.
2. **Cross-tier comparison is lenient on missing kickers.** A 3-card pair has one kicker; a 5-card
   pair has three. Comparing top to middle compares `[category, pairRank, kicker]` against
   `[category, pairRank, k1, k2, k3]` and stops at the shorter — so a tie on what both hands
   actually have is a tie, and **a tie is not a foul**. Getting this wrong fouls legal arrangements,
   which players experience as the game stealing from them. Put it in the tests first.
3. **The wheel is a setting.** `rules.wheel` is `'low'` (A-2-3-4-5 is the lowest straight) or
   `'second_highest'` (it sits above K-Q-J-10-9 and below A-K-Q-J-10). Both are played in Myanmar;
   pick your house rule, copy it onto the game row at the deal, and let the evaluator read it from
   its argument rather than from a module constant.

```js
// The whole 13, before any comparison: ဒရယ်ဂွန် (A-K 13-card straight), six pairs, three straights,
// three flushes. Returns the highest one found, or null.
export function findNatural(hand, rules) { … }

// The foul check (ဖဲပျက်) and the labels the table shows.
//   { complete, foul, reason, tiers: [{tier:'top', category, label}, …] }
export function readArrangement({ top, middle, bottom }, hand, rules) { … }
```

### 3.5 Scoring (`russian-scoring.js`) — the payout matrix

> **Built, and not as this section first planned it.** The plan opened with one `unit_value` for the
> whole table plus scoops, a home-run multiplier and naturals. What was asked for and built instead
> is **one rate per tier** and an **အဆ** on the hands worth more than a win. Scoops, home runs and
> naturals are **not** built and are not settings; the text below describes what the code does.

```js
// seats: [{ userId, arrangement: { top, middle, bottom }, fouled }]
// rates: { top, middle, bottom }               points the winner of that tier collects
// times: { top_trips, quads, straight_flush }  the အဆ a dearer winning hand multiplies it by
// -> { pairs: [{ a, b, top, middle, bottom, top_points, …, reason, points }],
//      seats: [{ userId, fouled, delta }] }
export function scoreRussianGame({ seats, mode, dealerUserId, rates, times, rules }) { … }
```

**Which pairs settle** is the room's `mode`:

- `all_pairs` — ပတ်လည်ရှင်း: every seat against every other. Four seats make six pairs.
- `vs_dealer` — ဒိုင်နှင့်သာ: every player against the ဒိုင် and never against each other. Four
  seats make three pairs, the ဒိုင် is the left-hand side of every one of them, and two players never
  pay each other.

**What a tier pays.** `rates[tier]`, multiplied by the **အဆ of the hand that WON it**:

| Tier | Hand worth more than a win | Setting |
| --- | --- | --- |
| top (3 cards) | ထိပ်သုံး — three of a kind | `top_trips_times` |
| middle, bottom (5 cards) | လေးချပ် | `quads_times` |
| middle, bottom (5 cards) | စထရိတ်ဖလပ် | `straight_flush_times` |

The winner's hand decides it and the loser's never does: a player beaten with four aces by a
straight flush pays the straight flush's အဆ, however the two are priced. An အဆ below one is read as
one — never a discount. A tie in a tier moves nothing.

**ဖဲပျက် (a foul)** loses all three tiers to every opponent who did not foul, at those opponents'
own hands' အဆ. **Two fouled players settle nothing between them** — having both pay would make
points out of nothing.

**The invariant, asserted over a sweep of generated games** (`test/russian-scoring.test.js`):
`seats.reduce((n, s) => n + s.delta, 0) === 0`, fouls included. The game moves points between the
players and creates none.

**The house fee.** `fee_percent`, **5 by default**, taken from a seat's net winnings and from
nothing else — and only when `shan_house_ledger_enabled` is on, following `settleBig2Game`'s rule
that *the house only takes a cut it can record*.

**The hold.** `russianMaximumLoss` is what stops a player entering a game they cannot pay for: every
opponent taking all three tiers with the dearest hand each tier can hold.

```js
const five = Math.max(1, times.quads, times.straight_flush);
const perOpponent = rates.top * Math.max(1, times.top_trips) + rates.middle * five + rates.bottom * five;
const opponents = mode === 'vs_dealer' ? (isDealer ? players - 1 : 1) : players - 1;
return perOpponent * opponents;
```

At a ဒိုင် table the two holds differ, and that matters: a player faces only the ဒိုင်, but **the
ဒိုင် faces the whole table**, so the ဒိုင်'s hold is three shares where a player's is one. The deal
checks each seat against its own figure and refuses the game if any of them is short — one
transaction, so a seat that cannot pay rolls the other seats' holds back with it.

### 3.5a Who sets the figures

The split asked for, and built:

| Table | Whose figures | Held to a ceiling? |
| --- | --- | --- |
| `kind='public'` — the house's own | **the admin's** `russian_settings`, and the admin may edit each table | no: the admin's own table is whatever the admin says |
| `kind='private'` — a player opened it | **the player who opened it**, and everybody who sits down there settles by those | yes: `rate_max` and `times_max` |

So the admin's figures never reach a players' table except as the starting point the form is filled
in with (`GET /russian/features`), and the only thing the admin says about a players' table is how
far it may go. A ceiling set below the house's own figure is raised to it, so a players' table may
always be set to whatever the house plays its own tables for.

Both sets of figures are **copied onto the game row** when the cards come out
(`db/migrations/044_russian_stakes.sql`), so changing a room or a setting cannot change a game
already being played — and `russian_game_pairs` records what every pair came to, tier by tier, so
"show me why I paid that" has an answer that is read rather than recomputed.

### 3.6 The bot arranger — measured, not assumed

A 13-card hand has exactly **72,072** splits: `C(13,5)` bottoms × `C(8,5)` middles, with the top
being whatever is left. That is small enough to enumerate every one of them, which means the bot
needs no cleverness and no heuristic search. I benchmarked it on this machine:

| Approach | Per hand | Legal (non-foul) splits found |
| --- | --- | --- |
| naive, re-evaluating every 5-card subset | **162 ms** | ~20–25k |
| memoising the 5-card evaluator by sorted key (1,287 distinct subsets) | **82 ms** | ~20–25k |

So: enumerate all 72,072, keep the legal ones, score them with a weighted tier heuristic, take the
best. 82 ms per bot, at most 3 bots, once per game — and only inside the lock or deal transaction,
never per request. If you ever want it cheaper, rank the 1,287 bottoms first and only expand the
best 100 (~6 ms) — but measure before you bother.

The same function serves three purposes, which is why it is worth getting right:

1. the house's bots arranging their own hands;
2. **auto-arranging a seat that let the window run out** (§2.5);
3. a **ဖဲစီပေး** ("arrange for me") button for players — a real feature, not a crutch: thirteen cards
   into three hands is the part of this game that intimidates new players.

### 3.7 API

```
GET    /russian/features                     is the game on, and what a table may be played for
GET    /russian/rooms                        the lobby
POST   /russian/rooms                        open a table
POST   /russian/rooms/:id/join | /leave | /close
GET    /russian/rooms/:id/table              THE polled endpoint — locks the table if due, then answers
POST   /russian/rooms/:id/start              deal
POST   /russian/games/:id/arrange            save a draft / submit
POST   /russian/games/:id/lock               ဒိုင်ဖမ်း — the dealer locks the table
GET    /russian/games/:id/result             past the lock only

GET    /russian/settings                     admin
PUT    /russian/settings                     admin
GET    /russian/rooms-admin                  admin
POST   /russian/rooms-admin                  admin — the house's own tables
PATCH  /russian/rooms-admin/:id              admin
POST   /russian/rooms-admin/:id/close        admin
```

`GET /rooms/:id/table` during `arranging`, for the seat reading it:

```json
{
  "room": { "id": 4, "name": "ရာရှင် ၁", "kind": "public", "mode": "all_pairs",
            "seats": 4, "unit_value": 500, "people_count": 2, "bot_count": 2 },
  "joined": true,
  "members": [{ "id": 7, "username": "ko_ko", "name_mm": "ကိုကို", "points": 42000 }],
  "my_points": 42000,
  "game": {
    "id": 31, "status": "arranging", "mode": "all_pairs", "dealer_user_id": null,
    "unit_value": 500, "fee_percent": 5,
    "rules": { "wheel": "second_highest", "naturals": true,
               "scoop_units": 6, "home_run_times": 2, "foul_units": 6 },
    "arrange_deadline_ms": 1765200060000,
    "server_now_ms": 1765199940000,
    "seats": [
      { "user_id": 7,  "seat": 0, "submitted": false, "auto_arranged": false, "bot": false },
      { "user_id": 8,  "seat": 1, "submitted": true,  "auto_arranged": false, "bot": true  }
    ],
    "my_cards": [{ "rank": "A", "suit": "spades" }, "…13 in all"],
    "my_draft": { "top": [], "middle": [], "bottom": [] },
    "my_check": { "complete": false, "foul": false, "reason": null, "tiers": [] },
    "my_natural": null,
    "can_lock": false
  },
  "last_result": null
}
```

`POST /games/:id/arrange` — the one call a player makes, and it is **idempotent by content**: the
latest valid submission simply replaces the previous one until the lock.

```json
// request
{ "top":    [{"rank":"K","suit":"hearts"}, "…3"],
  "middle": ["…5"],
  "bottom": ["…5"],
  "submit": true }

// response
{ "draft": { "top": ["…"], "middle": ["…"], "bottom": ["…"] },
  "submitted": true,
  "check": {
    "complete": true, "foul": false, "reason": null,
    "tiers": [
      { "tier": "top",    "category": "pair",       "label": "K ကပ်" },
      { "tier": "middle", "category": "flush",      "label": "ဟက် ဖလပ်" },
      { "tier": "bottom", "category": "full_house", "label": "၉ သုံးချပ် + ၄ ကပ်" }
    ]
  },
  "natural": null }
```

A **foul** comes back as `200` with `check.foul = true` and a reason, **not** as a `400`. Fouling is
a legal move a player is allowed to make with their eyes open; the server's job is to say so clearly
and then honour it.

Past the lock, `game` carries every hand and the matrix:

```json
{ "id": 31, "status": "showdown",
  "showdown_until_ms": 1765200072000, "server_now_ms": 1765200061000,
  "locked_by": 7, "lock_reason": "dealer",
  "seats": [
    { "user_id": 7, "seat": 0,
      "top":    [{"rank":"K","suit":"hearts"}, "…"],
      "middle": ["…"], "bottom": ["…"],
      "categories": { "top": "pair", "middle": "flush", "bottom": "full_house" },
      "fouled": false, "natural_kind": null,
      "units": 7, "delta": 3500, "fee": 175 }
  ],
  "pairs": [
    { "a": 7, "b": 8, "top": 1, "middle": 1, "bottom": -1, "reason": "tiers",  "units": 1 },
    { "a": 7, "b": 12, "top": 1, "middle": 1, "bottom": 1, "reason": "scoop",  "units": 6 }
  ] }
```

---

## 4. Mobile client (Flutter)

### 4.1 The files, and what they copy

Following the Big 2 set exactly, so the next person reading the code finds what they expect:

| File | What it is | Its Big 2 twin |
| --- | --- | --- |
| `lib/screens/russian_rooms_screen.dart` | the lobby: the house's tables and the players' own | `big2_rooms_screen.dart` |
| `lib/screens/russian_table_screen.dart` | **the only thing that talks to the server**: polls, submits, locks, holds the drawer | `big2_table_screen.dart` |
| `lib/screens/russian_table.dart` | the felt: three tier slots, the hand rail, the other seats. Talks to nothing | `big2_table.dart` |
| `lib/screens/russian_arrange.dart` | pure helpers: shape checks, tap-to-place, which slot a card may go to | `big2_plays.dart` |
| `lib/screens/russian_result_overlay.dart` | the showdown: three hands a side, the matrix, the chips moving | `big2_result_overlay.dart` |
| `test/russian_arrange_test.dart` | widget and logic tests | `big2_plays_test.dart` |

Reuse without copying: `shan_seats.dart` (`shanPlayerName`, `shanPointLabel`, `shanSeatPosition`) as
`big2_table.dart` already does, `card_shuffle_animation.dart`, and `services/sound_service.dart`.

### 4.2 The screens, in order

1. **Lobby** — the house's ရာရှင် tables and players' own, each showing `unit_value`, `mode`
   (ပတ်လှည့်ရှင်း / ဒိုင်နှင့်ရှင်း), seats taken, and what a seat must show to be dealt in
   (`maximumLoss`, so nobody joins a table they will be refused at).
2. **Table, waiting** — seats round the felt, ပွဲစမည် for whoever may start it, the ingredients in the
   drawer. This is `WAITING`, and it is the room, not a game.
3. **Table, arranging** — the screen that matters. §4.3.
4. **Showdown** — every hand face up in three rows, tier by tier, with the winner of each tier marked
   and the units beside it. Then `russian_result_overlay.dart` over the top: WIN / LOSE, the units,
   the fee, and the wallet counting to its new figure — the overlay that already exists for Big 2,
   with the matrix added under it.

### 4.3 Arranging thirteen cards on a phone

The hard UI problem of this game. Landscape, as both other tables already force
(`SystemChrome.setPreferredOrientations`).

```
┌──────────────────────────────────────────────────────────────┐
│  ထွက်မည်      ရာရှင် ၁ · ၁ ယူနစ် = ၅၀၀      ⏱ ၁:၄၂    ⓘ  ☰ │
├──────────────────────────────────────────────────────────────┤
│   seat 2 ✓submitted        seat 3 ⏳arranging                │
│                                                              │
│   အပေါ် (၃)      ┌──┐┌──┐┌──┐                  K ကပ်        │
│   အလယ် (၅)      ┌──┐┌──┐┌──┐┌──┐┌──┐          ဟက် ဖလပ်     │
│   အောက် (၅)     ┌──┐┌──┐┌──┐┌──┐┌──┐          ၉ ဖူးဟောက်   │
│                                                              │
│   ✓ ဖဲမပျက်ပါ                                               │
├──────────────────────────────────────────────────────────────┤
│  ┌──┐┌──┐┌──┐┌──┐┌──┐┌──┐┌──┐  (the cards not yet placed)   │
│  ဖဲစီပေး   ပြန်စီမည်            တင်မည် (၁၃/၁၃)              │
└──────────────────────────────────────────────────────────────┘
```

**Tap-to-place is the primary interaction, not drag.** Reasons, in order: the Big 2 table already
teaches tap-to-lift and players know it (`onToggle` in `big2_table.dart`); a 13-card rail on a
5-inch screen gives each card ~30 px of width, which is below a reliable drag target; and a drag
that fails leaves a card in limbo whereas a failed tap does nothing. The flow:

- tap a card in the rail → it lifts (the `_card(lifted: true)` animation already written);
- tap a tier slot → every lifted card drops into it, in order, as far as it has room;
- tap a card already in a tier → it goes back to the rail;
- **multi-select works**: lift five, then tap အောက် once.

Offer `LongPressDraggable` + `DragTarget` as a *second* path for players who want it, but ship
tap-to-place first and do not let the drag affordance delay the release.

**Where the ranking labels come from.** Not from a Dart evaluator. The screen sends the draft to
`POST /arrange` (debounced ~400 ms after the last placement) and renders `check.tiers[].label` and
`check.foul` from the reply. One source of truth for the rules, and the draft is saved on the server
as a side effect — which is what makes reconnection free. A **local shape check only** (3/5/5, all
13 used) runs instantly so the တင်မည် button enables without a round trip.

**The foul warning.** `check.foul` → the strip under the tiers turns red with the reason
(`အလယ်ဖဲသည် အောက်ဖဲထက် ကြီးနေပါသည်`), and တင်မည် asks for a confirmation rather than refusing:
a player may submit a foul if they mean to. A toggle in the drawer (`ဖဲပျက် သတိပေးချက်`) turns the
live warning off for players who find it patronising — the brief asked for it optional, and it should
be, but default it **on**.

### 4.4 Reconnection

Nothing special to build, which is the point:

- the draft is server-side → `game.my_draft` repopulates the tiers on the first successful poll;
- a failed poll shows the `Icons.cloud_off` chip already in `big2_table_screen.dart` and keeps the
  last view rather than blanking;
- the countdown is drawn from `arrange_deadline_ms - server_now_ms`, never from the phone's clock,
  so a phone with a wrong time still sees the right window (both existing tables do this);
- if the player returns after the lock, they land in the showdown and see what happened. No
  "rejoin" path, no state to replay.

### 4.5 Polling, and the one good use of the socket

| Phase | Interval | Why |
| --- | --- | --- |
| `arranging` | **3 s** | the only thing that changes is who has submitted. Big 2 polls at 1.5 s because a card can land at any moment; nothing lands here |
| `showdown` | **1 s** | the window is counting down to the next game |
| waiting, no game | 3 s | seats and wallets change at a human pace |

Then add **one** notice to `src/live.js`: when a game locks, `notifyUsers(seatIds, 'russian', {
room_id })`. The app's existing socket listener re-reads the table at once, so the showdown lands
instantly instead of up to three seconds late — the one moment in this game where three seconds is
visible. The socket still carries **no game state**; it says "look again", exactly as the `terms`
notice does today.

### 4.6 Sound

The table sounds are already built and wired (`lib/services/sound_service.dart`), so this comes free:

| Moment | Sound |
| --- | --- |
| sitting down at the table | `cardShuffle()` under `CardShuffleAnimation` |
| the deal | `dealCards()` (flipcard → carddrop) |
| a card dropping into a tier slot | `cardDrop()` |
| the lock / ဒိုင်ဖမ်း | `chips()` |
| a natural or a scoop revealed | `success()` |
| the settlement | `returnChips()` on a win, `loseChips()` on a loss |

---

## 5. Roadmap

Each phase ends with something that can be checked, and in this repo "checked" means `npm test`
passes and `flutter analyze` is clean.

### P0 — the rules, with no database (the only phase with real risk)
`russian-cards.js`, `russian-hands.js`, `russian-scoring.js`, and the two test files that matter:
`test/russian-hands.test.js`, `test/russian-scoring.test.js`.

Done when: every category is recognised, the cross-tier comparison is lenient on missing kickers,
both wheel settings are covered, every natural is detected, and a generated sweep of random games
asserts `sum(delta) === 0`. **Do not start P1 before this passes.** Everything after it is plumbing
you have written twice already; this is the part that is new.

### P1 — schema, settings, tables
`043_russian.sql`, `russian-settings.js`, `russian-rooms.js`, the lobby and room half of
`routes/russian.js`, `test/russian-room-api.test.js`. The game stays switched off (`enabled: false`).

Done when: an admin can open a house table and a player can open, join and leave one, with the game
disabled for everybody else.

### P2 — the lifecycle
`russian-game.js`: deal, `/arrange`, `/lock`, the lock transaction, `publicRussianGame`, settlement.
`test/russian-game-api.test.js`.

Done when: two JWTs can play a whole game end to end over HTTP, wallets balance, and the redaction
test proves one player's hand never appears in the other's payload before the lock.

### P3 — bots, timeouts, recovery
`russian-bot.js` (the enumerating arranger), the timeout lock in the table read, the background
worker in `server.js`, auto-arrange for an absent seat, `test/russian-bot.test.js`.

Done when: one player against three bots plays a complete game; a game whose players all walk away
still settles within one worker tick; and the bot never produces a fouled arrangement.

### P4 — the table (Flutter, MVP)
`russian_rooms_screen.dart`, `russian_table_screen.dart`, `russian_table.dart`,
`russian_arrange.dart`: tap-to-place, the server's labels, submit, showdown.

Done when: a release APK plays a real game against bots on a phone.

### P5 — the admin surface
`online-admin-mobile/lib/screens/russian_screen.dart`, copied from `big2_screen.dart`: enable,
`unit_value` and its ceiling, `arrange_seconds`, `fee_percent`, `mode` default, the rule switches,
and the house's tables.

### P6 — polish
`russian_result_overlay.dart` with the matrix, the showdown reveal, the sounds, `ဖဲစီပေး`, the
`LongPressDraggable` second path, the socket notice, `docs/russian-rules.md` for the players.

### P7 — production
Turn `enabled` on behind the same flag pattern the other games use; set `unit_value` ceilings; watch
the first real tables; bump `pubspec.yaml` and cut the APK into `release/`.

A reasonable shape, if you want one: **P0–P2 is where the care goes, P3–P4 is the bulk of the
typing, P5–P7 is a day each.** P0 is the phase to resist rushing.

---

## 6. The house rules, as they were settled

These were open questions in the first draft of this plan. They are now settings, with these
defaults (`services/russian-settings.js`):

| Setting | Default | Note |
| --- | --- | --- |
| `mode` | `all_pairs` | a room may be either; a `vs_dealer` room's ဒိုင် is whoever dealt it |
| `wheel` | `second_highest` | A-2-3-4-5 above K-high and below A-high |
| `top_rate` / `middle_rate` / `bottom_rate` | 100 / 100 / 200 | the back is dearer to win than the front |
| `top_trips_times` | 3 | ထိပ်သုံး |
| `quads_times` | 4 | လေးချပ် |
| `straight_flush_times` | 5 | စထရိတ်ဖလပ် |
| `fee_percent` | **5** | the house takes 5% of net winnings by default when the house ledger is enabled |
| `rate_max` / `times_max` | 10000 / 20 | the ceilings a players' own table must stay inside |
| `arrange_seconds` | 120 | thirteen cards into three hands is slower than it looks |
| `lock_after_seconds` | 30 | the earliest a ဒိုင် may ဒိုင်ဖမ်း |
| both players fouled | nothing changes hands | not a setting: the alternative creates points |
| `timeout_policy` | the bot arranges for the seat | not a setting: fouling an absent player would punish a lost signal |

**Still not built, and not settings:** scoops, the home-run multiplier, and the naturals
(ဒရယ်ဂွန်, six pairs, three straights, three flushes). If you want any of them, say which — each is a
rate, an အဆ and a line in `scoreRussianGame`, and the home run needs the care noted in §3.5 about
staying zero-sum.

## 7. What this plan deliberately does not do

- **No new language, store or socket framework.** §1.
- **No client-side rule engine.** The app knows 3+5+5 and nothing else about poker; every ranking,
  foul and label on screen came from the server (§4.3). This is what makes the game cheat-proof and
  also what makes a rule change a server deploy rather than an app release.
- **No turn queue, no per-move windows, no bot clock per seat.** The game does not have turns (§0).
- **No reuse of Big 2's card module.** The two games disagree about what the `2` is worth, and
  sharing `RANKS` between them is how that becomes a bug in both.
