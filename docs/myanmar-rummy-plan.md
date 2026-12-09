# ပိုကာ (၁၃ ချပ်ပိတ်) — multi-game architecture and delivery plan

This is a proposed addition to the existing platform, not a description of implemented features.
ပိုကာ is a separate turn-based 13-card melding game. ရာရှင် remains the simultaneous three-tier
Chinese poker game; neither its hands, settlement rules nor active-game schema are repurposed.
Both reuse accounts, point wallets, admin controls, the existing game selection and `/ws` transport.
The baseline ရာရှင် plan and its P0–P7 roadmap remain in [russian-plan.md](russian-plan.md).

**Local prototype progress:** standalone deck, meld-validation helpers and in-memory turn transitions
exist under `src/games/myanmar-rummy/`, with isolated unit tests. Migration 045 and a transaction
store prototype persist round snapshots, but they have only been tested on isolated local databases.
They are not yet wired into a live room, wallet, worker, HTTP route, WebSocket or mobile app; they do
not make the game playable.
The local room-service prototype validates room settings, admin ceilings, 3–5-seat limits, membership
and active-round restrictions in caller-owned transactions; it is not wired to routes or the lobby.
Its current explicit-leave restriction during a round is provisional and needs a product decision.
The local start-round implementation calculates a conservative reserve and atomically writes the deal,
reservations and game-point holds. It requires `myanmar_rummy_money_ready=1`, which remains disabled
in production. Isolated tests cover holds, settlement and disconnect recovery. Further end-to-end
verification and outstanding decisions are required before enabling paid play.

## 1. Rules and explicit decisions

- **Confirmed deck:** two standard 52-card decks plus four printed jokers, for exactly 108 physical
  cards. A table starts with **3, 4 or 5 players**; fewer than three cannot start, and a sixth seat
  cannot join. Each gets 13, then one card is turned face up. The initial stock therefore contains
  68, 55 or 42 cards respectively. Validate the same limits at room creation, seating and the deal.
  Cards have unique opaque IDs including deck/copy identity;
  suit and rank alone do not identify a physical card in two-deck games. The server uses a
  cryptographically secure shuffle and never exposes the seed or undealt order during a round.
- Deal 13 each, turn one remaining card face up, and keep the rest in the closed draw pile. A turn
  draws the stock top or the face-up discard top, then discards one. A normal discard is face-up.
  The owner alone sees their 13/14 cards; only the public discard top and stock count are visible.
- Melds cover exactly 13 different physical cards in groups of 3, 4 or 5. A run uses one suit and
  consecutive ranks; A-2-3 and Q-K-A are allowed, but K-A-2 is not. A set has 3 or 4 cards of the
  same rank with different represented suits. A natural card may appear in only one meld.
- Printed joker and/or configured wild ranks can substitute in an impure run or set. At most one
  represented card of a particular suit/rank can occur in a meld; this forbids duplicate represented
  suits in a set even with two decks. A pure run contains no printed joker or substituted wild.
  **Before implementation**, decide whether a wild-rank natural used as its printed card can count
  in a pure run, whether multiple jokers may fill a meld, whether an all-wild meld is valid, whether
  additional non-joker wild ranks are enabled, and whether taking the top discard then immediately discarding
  that same physical card is allowed. Persist these settings in the round's immutable rules snapshot;
  do not infer choices from the word “joker”. The four printed jokers are always in the 108-card deck;
  their exact substitution constraints must be agreed before enabling paid play.
  **Confirmed cross-meld restriction:** within one player's declared arrangement, if a joker is
  assigned to represent 2♠, neither physical copy of the natural 2♠ may be used in another run or
  set in that arrangement. The same rule applies to every substituted suit/rank: a joker's chosen
  represented face excludes all natural copies of that face from the player's other melds. Thus a
  joker representing 2♠ cannot coexist with a natural 2♠ in a different run, three-card set or
  four-card set. Check represented faces across the entire declaration, not just each group. A
  violation is an invalid show. This rule is scoped to the declaring player's arrangement; one
  player's private melds must not prohibit another player's independently held cards.
- The configured pure-sequence requirement applies to a valid declaration. A player declares only
  while holding 14 after drawing, identifies one face-down discard and submits the remaining 13 as
  explicit groups. The server verifies ownership, exact cover, all group rules and the pure-run rule.
  Invalid **structurally valid** declarations end the round immediately with wrong-show compensation
  based on the pre-set game stake and the လုံးဖဲ amounts; malformed requests, wrong-turn actions, stale revisions, and cards not owned
  are rejected without a penalty. Invalid declarations cannot be used to inspect other hands.
- **မှားပိတ်:** a wrong show immediately ends the round. The declarer pays the room's game
  fee to each other participant; all participants also settle လုံးဖဲ pairwise once. Each participant
  separately pays the no-winner fee of 5% of their own game fee, rounded up. The face-down
  declaration discard counts towards the declarer's လုံးဖဲ, both for valid and wrong shows.
  Reserve obligations before dealing and settle atomically and idempotently. After settlement,
  automatically start a fresh round with the same players if their new holds can be funded. If a
  new round cannot start, preserve the completed settlement and report the reason for retry.
- **လုံးဖဲ:** the owner identifies 7♦ (ဒေါင့် ၇), A♠ (စပိတ် A), and printed jokers as လုံးဖဲ.
  The admin must be able to configure permitted လုံးဖဲ in the backend dashboard, and the user must
  be able to choose the room's လုံးဖဲ while creating it, subject to admin controls. A face selection
  applies to both physical copies in the two decks; printed jokers have four unique physical IDs.
  Snapshot the effective selection at deal. The owner confirms **လုံးဖဲ is specially counted at
  settlement**, not a designation that makes a natural 7♦ or A♠ a substitute in melds. Printed
  jokers may still act as substitutes under the separately specified Joker rules. The လုံးဖဲ payout
  per-card rate is configured by the admin for its tables; a user creating a room can set that room's
  own rate within admin-defined limits. Equal လုံးဖဲ counts between two players cancel, so neither pays
  the other for those matching units. Two လုံးဖဲ with the same **rank and suit** (the two copies of
  one face) count as **three units** rather than two. The owner confirms that `7♦ 7♦ A♠ A♠`
  counts as **six units**. Two printed jokers of the same color also count as **three units**.
  In particular, the two physical A♠ cards together count as 3 units and the two physical 7♦
  cards together count as 3 units. The owner confirms `A♠ A♠ 7♦` counts as 4 units: the pair is
  3 and the single is 1. Wrong-show compensation is a separate payment, not a charge for
  a correct declaration.
  Assign each of the four physical joker IDs its color in the server deck: **two red and two black**,
  as confirmed by the owner. **Confirmed settlement direction:** in every pair of players,
  the one with fewer လုံးဖဲ units pays the one with more `(difference in units × per-unit rate)`;
  equal units pay nothing. This is pairwise around the table, so the signed totals sum to zero
  before any separately agreed fee. All participants are eligible after a wrong show.
  Snapshot the room's rate and rule when a round starts; changing them
  must not alter a live round. The earlier tentative per-count rate schedule is superseded by this
  per-card rate and three-unit pair rule.
- **Upper and lower indicators:** after dealing, expose the upper and lower indicator cards. The
  lower card stays out of play; the upper card may be taken only by the starting player on their
  first action, and its indicator face remains visible afterward. Natural faces match both rank
  and suit; jokers match color. One matching owned card adds one unit; two add three units, in
  addition to configured လုံးဖဲ. A physical card is counted only once within the indicator
  component even if both indicators have the same face. Cards drawn later count if held at
  settlement. Reserve an additional maximum four indicator units per opponent before dealing.
- **Correct declaration:** when one player wins, every other player pays the winner the room's
  pre-agreed game fee; လုံးဖဲ is settled separately pairwise around the table. Example: three
  players, game fee 10: each of the two losers pays the winner 10 points before လုံးဖဲ.
  Each player's worst-case obligation must be reserved in their game-point wallet before dealing,
  then any unused balance returned when the round settles. Exact reserve arithmetic and treatment
  of all possible settlement paths still need to be proved before activating wallet mutations.
- **Owner correction:** “point” means spendable game-wallet points used to settle money, not card
  face-value marks. Do not assign J/Q/K/A = 10, add face values, apply an 80-point deadwood cap, or
  calculate monetary losses from an invented deadwood score. A valid winner receives the room game fee from each opponent. A wrong show ends the round;
  its declarer pays each opponent the game fee. လုံးဖဲ is settled pairwise in both cases.
- **No-winner rule:** charge each participant 5% of their own game fee, rounded upward to a
  whole point (0.5 → 1). This also applies when a wrong show ends the round, in addition to
  its game-fee and လုံးဖဲ settlement. When the draw pile runs out without a declaration, the
  round is WIN WIN: charge the 5% only, with no game-fee transfers and no လုံးဖဲ settlement.
  The last player may declare after drawing the last card before discarding. The existing house ledger
  is credited atomically. Neither the round nor an individual player's turn has a deadline.
  No production activation before all paths and reserves are agreed and tested.

## 2. Shared multi-game architecture

The existing repository has separate Big 2 and ရာရှင် services/routes and a shared authenticated
Express API, libSQL `withTransaction`, game point wallet and `/ws` (`src/live.js`). Introduce a small
registry keyed by a stable `game_type` (`russian`, `myanmar_rummy`) with explicit strategy contracts:

```
Lobby/API → authenticate + scope → transaction → game strategy → persisted state + wallet
                                              └→ after commit: user-targeted WS notice → REST refresh
```

- Strategy implements `createRoom`, `join`, `leave`, `startRound`, `applyAction`,
  `advanceDeadline`, `publicView`, `settle` and rules validation. Server-owned registry dispatches;
  client never chooses executable code. Keep per-game state machine and evaluator inside its own
  module. Extract only common room identity, membership authorization, idempotency and wallet
  primitives once behavior is proven. Do not rewrite deployed ရာရှင် to fit a new abstraction in the
  first Rummy release. The shared lobby can aggregate existing and new room lists with game type,
  while game-specific endpoints remain compatible with current clients.
- Backend rule configuration is authoritative: validate server-side global defaults and allowed
  ranges, and any permitted room-specific overrides, including pure-sequence requirement, joker
  substitution policy, turn timing, wrong-show compensation and the agreed settlement/fee
  terms. Only authorized admins can change defaults; room creators may change only explicitly
  allowed fields within the admin's ceilings. Never accept rule outcomes from clients. Persist the
  effective, versioned rules on every round when it starts, so later admin edits cannot change a
  live round or its payout. The 108-card composition and 3–5-player limits are fixed for this mode
  unless the owner explicitly changes the product rule later.
- Suggested files: `src/games/registry.js`, `src/games/myanmar-rummy/{cards,melds,scoring,engine,
  view,worker}.js`, `src/routes/myanmar-rummy.js`, dedicated migration and tests. The common wallet
  remains `src/services/game-points.js` and house ledger `shan-house-wallet.js`. Use a distinct
  rummy namespace in deterministic transaction request IDs, never reuse Russian IDs.
- Keep one private authoritative round state persisted in libSQL with a rules snapshot, turn/phase,
  deadline, stock, discard, hands and state revision. A unique index prevents two active rounds in
  one room; atomic write transactions cover state mutation and point holds/settlement. Validate user,
  room membership, seat, phase, current turn, deadline and exact card IDs inside the transaction.
  Compare-and-set revision plus idempotency key protects retries and concurrent draw/discard/timeout.
  Lock/configuration changes affect only future rounds. Hidden state is never sent via REST errors,
  WebSocket payloads, logs or other players' drafts. Restrict game-result reads to authorized members.
- Existing `/ws` sends notices rather than authoritative hands: after a committed transition notify
  authorized room members with `{type, room_id, round_id, revision}`, who re-fetch their redacted
  view. Deal no private cards in broadcast. Reconnect re-fetches a snapshot and deadline. The current
  WebSocket fanout is process-local: for multiple server instances add a shared event relay/outbox or
  keep polling as a fallback; do not claim cross-instance instant delivery until tested.

## 3. State machine and recovery

```
WAITING → [DEALING transaction] → TURN_DRAW → TURN_DISCARD ──discard──→ next TURN_DRAW
                                      │              │
                                      │              └─declare→ [VALIDATION + SCORING transaction] → RESULT
                                      └─stock empty→ WIN WIN settlement
```

`DEALING`, `DECLARING_VALIDATION` and `ROUND_SCORING` are atomic transitions rather than persistent
in-between states. Persist `TURN_DRAW`, `TURN_DISCARD`, `RESULT` and terminal `SETTLED`/`CANCELLED`;
store whose turn, phase, revision, deadline and lock/settlement audit. Wallet holds and deal commit
together. Valid show, recorded outcomes, fee and all wallet changes commit together, once.

For an invalid show, record the face-down card and end the round immediately. Settle the
wrong-show game fees, pairwise လုံးဖဲ and each participant's 5% fee atomically. Keep the
face-down card in private muck for conservation and include it in the declarer's လုံးဖဲ count.

The face-up discard pile is not recycled when the stock is exhausted; settle WIN WIN. The player
draws, chooses a card and presses Next with no turn deadline. A player who disconnects has three
minutes to reconnect; otherwise settle as a wrong show, including the game fees, pairwise လုံးဖဲ and
5% per player. Persist heartbeats and resolve the expired absence atomically, once.

A background worker checks expired disconnect grace periods in a write transaction and retries
failures without double settlement. Process restart, duplicated workers, slow notifications, closing the app,
and empty stock must not create or lose cards or funds. For multi-instance deployment, use database
locking/CAS and test it against the actual production libSQL deployment, not just an in-memory lock.

## 4. Meld validation and settlement

Card instance IDs map to indices 0–12 in the 13-card hand; the server validates card IDs before
computation. Each subset is a 13-bit mask. Enumerate subsets of size 3, 4 and 5 (at most
C(13,3)+C(13,4)+C(13,5) = 2,288); validate each as a set or run. For a run, try bounded legal
same-suit rank intervals with ace low or high, fill missing positions with permitted wilds, and
reject duplicate physical cards/positions or illegal wrap. For sets, choose the common rank, reject
duplicate natural suits, then assign wilds to unused represented suits. Tag each candidate mask with
possible interpretations and whether any interpretation is pure. Enumerating interpretations, not
only masks, matters when a wild card has both natural and substituted uses. Each interpretation also
records substituted faces and natural faces so the solver can reject a joker-face/natural-face
conflict across different melds. A mask plus `hasPure` alone is insufficient: memoization must also
include the relevant represented/natural face constraints or use an equivalent exact-cover search
with conflict checks.

For declaration, validate the player's exact groups directly, or solve `canCover(mask, hasPure)`
with memoization over disjoint candidate masks and the cross-meld face constraints. Start from mask 0 and choose the first uncovered card
to avoid permutations; accept only all 13 covered and `hasPure` when required. The declared discard
must be the fourteenth owned card, not included in any group. Repeat validation inside the same
transaction that ends the round.

Do not calculate loser payments from card face values. Define any necessary unmatched-card handling
only after the owner specifies the actual ဖဲသတ် settlement rule. Save approved settlement inputs for
the result screen and audit. Compare the declaration solver with brute force on small generated hands;
cover overlapping candidates, duplicate
deck instances, all ace boundaries, wild ambiguity, 5+5+3 and 4+3+3+3, invalid groups, and retries.

## 5. Mobile and administrative experience

- Add ပိုကာ to the existing user Game Room; lobby cards state game, room size, stake, timer, deck and
  joker/pure-run rules. Admin web and admin app get separate settings and public-room controls like
  the existing games. Private and public room scope follows existing permissions.
- Landscape table: closed deck, visible top discard, current player, countdown, own hand and named
  meld trays. Tap or drag uniquely identified cards into 3/4/5-card groups. Auto-group is a local
  suggestion or server-assisted proposal; sort by suit/rank changes only presentation. Show pending,
  valid/invalid and pure/impure indicators, and always treat the server's answer as authoritative.
  Do not display other players' hands or unvalidated guesses as truth.
- Draw/discard animations are keyed by committed revision, avoid replay on re-fetch/reconnect, and
  can be disabled. Provide an optional server-backed suggestion: show a valid arrangement and its
  discard only if the server verifies it under the snapshotted rules; if no valid arrangement exists,
  say so. Players may also arrange and declare manually; every declaration is revalidated on the
  server and a wrong show has the agreed consequences. Player actions use disabled/pending states and idempotent retries. A discard or
  show visibly distinguishes a face-down declaration discard. Wrong-show confirmation clearly says
  the actual configured penalty. Show clear offline/reconnect states and the server countdown.
- Result screen shows each player's server-calculated groups, applicable compensation, rate,
  fee and point changes, consistent with privacy policy. The existing user profile, wallet, online
  presence and notification transport stay shared; do not merge the two games' settlement screens.

## 6. Phased roadmap and acceptance gates

This extends, rather than resets, the existing ရာရှင် P0–P7 plan; do not mark its historical phases
complete from the roadmap alone. No timeline estimates are asserted before the unresolved rules are
decided and implementation scope is measured.

| Phase | Deliverable | Acceptance gate |
| --- | --- | --- |
| R0 | Confirm joker substitution, ဖဲသတ် settlement, timeout, no-winner and wallet economics | Written rules approved; edge cases and fee/reserve examples agree |
| R1 | Unique deck IDs, evaluator and declaration | Unit/property tests and brute-force oracle; 108-card deck, four jokers, ace and exact cover |
| R2 | Room/state schema, registry and redacted views | Migration/rollback plan, role isolation, hidden-card tests, existing games unchanged |
| R3 | Atomic dealing, draw/discard/show, turn and wallet | HTTP integration, concurrency/idempotency, card conservation, wallet balance and fee tests |
| R4 | Timeouts, worker, reconnect and WebSocket notices | Crash/restart, multiple clients/workers, disconnected/all-wrong-show/empty-stock tests |
| R5 | Flutter lobby/table, admin web and app | Widget and device tests, accessible controls, no leaked cards, rules display |
| R6 | End-to-end staging and operations | Three-, four- and five-player games, current migrations, load, reconciliation, observability, backups and restore drill |
| R7 | Controlled production rollout | Explicit deployment decision, feature flag off by default, staged monitoring and rollback; release APKs |

Any disputed rules, real funds, production data migration, notifications and rollout need explicit
decisions; this plan does not perform them.
