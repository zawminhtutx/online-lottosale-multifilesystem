# ဘစ်ဂျူး (Big 2)

The house's second game. It is not a variant of ရှမ်းကိုးမီး and shares none of its code: there is no
banker, a card is worth its rank rather than a points total, and a game ends when somebody plays
their last card. The two games share only the **game point wallet** a player buys points into
(`docs/game-point-cards.md`) and the house ledger the fee is recorded in.

The rules live in `src/services/big2-cards.js` (the cards and what beats what),
`big2-settlement.js` (the money), `big2-game.js` (a game from the deal to the settlement),
`big2-rooms.js` (the tables) and `big2-settings.js` (what the admin sets). The database is
`db/migrations/042_big2.sql`; the API is `src/routes/big2.js`.

## The cards

Thirteen each, at a table of **two, three or four**. The rest of the deck stays out of the game, so
a hand is always the same size and a loser's penalty is on the same scale at every table.

**Rank**, lowest first: ၃ ၄ ၅ ၆ ၇ ၈ ၉ ၁၀ J Q K A **၂** — the 2 is the highest card in the game,
which is what names it. **Suit**, lowest first: **ဒေါင့် › ညှင်း › ဟက် › စပိတ်**. Two cards are never
equal, so no play is ever a draw.

## What may be played

| Play | What it is |
| --- | --- |
| **၁ ချပ်** | any card |
| **၂ ချပ်** | two of one rank |
| **၃ ချပ်** | three of one rank |
| **၅ ချပ်** | one of the five hands below |

The five-card hands, weakest first — a stronger kind beats a weaker one however small its cards, so
the lowest straight flush beats four aces:

**straight › flush › full house › four of a kind (with any fifth card) › straight flush**

A straight runs ၃-၄-၅-၆-၇ up to ၁၀-J-Q-K-A, and the public high straight **J-Q-K-A-၂** (the ၂ only as
that top — it beats every other straight). **A-၂-၃-၄-၅** and **၂-၃-၄-၅-၆** are not straights: the ၂
does not wrap and is not a low end. Every other five-card hand may hold a ၂ freely. Four of a kind
on its own is not a play — it goes with a fifth card.

Two hands of the same kind are separated by the card that decides each: the three of a kind in a
full house, the four in four of a kind, and the highest card otherwise. A tie on rank goes to the
suit.

## How a game runs

- **Who opens.** Whoever holds the **၃ ဒေါင့်**, and their first play must include it. At a table of
  two or three that card may not have been dealt at all; then whoever holds the lowest card in play
  opens, with anything.
- **Answering.** A play is answered only by **the same number of cards**, and only by one that beats
  it. A player who cannot or will not **Pass**.
- **Nobody passes to a clear table.** Whoever is on turn with nothing to beat has to play.
- **A trick.** When everybody else has passed, the table is cleared and whoever led it leads again,
  with any play they like.
- **The clock.** A player has the admin's window (`turn_seconds`, 30 by default) to move. Running out
  hands the seat to a bot, which plays the hand as its own until the player asks for it back, so one
  chair cannot hold up a game. Every player's own view of the table takes that move, so the game carries on as
  soon as anybody looks at it.
- **The end.** The first player to play their last card wins, and the game settles at once.

## What a game costs

A game is played for a **rate a card** (ကဒ်တစ်ချပ်), **entry money** (ပွဲဝင်ကြေး), or both — the table
says which when it is opened.

The cards still in a hand cost more the more of them there are, which is what keeps a hopeless hand
being played out rather than sat on:

| Cards left | Cost |
| --- | --- |
| 1–7 | the rate, a card |
| 8–9 | **2×** |
| 10–12 | **3×** |
| 13 (not one card played) | **4×** |

Then, with the winner's hand empty:

- **နိုင်သူသာ ရှင်း** — each loser pays their own hand to the winner, and nothing to each other;
- **ပတ်လှည့်ရှင်း** — every pair of players settles the difference between their hands, so a player
  left holding two cards collects from one holding ten even though neither won.

Entry money always goes to the winner. The settlement sums to nought before the fee: this game moves
points between the players and creates none.

**The house takes its cut of the pot alone** (`fee_percent`, 5% by default): a share of the entry
money the winner collects, and of nothing else. What the players win off each other's cards is
between them, so a table played for a rate a card with no entry money costs the house nothing and
earns it nothing. The cut is taken only where there is a ledger to record it in.

**In the money report.** Big 2 moves the same game point wallet as ရှမ်းကိုးမီး and writes the same
kinds of row — `bet` for the hold, `win` or `refund` for what comes back — so a player's Big 2 play
shows up in **ဂိမ်းပွိုင့် ငွေစာရင်း** beside their ရှမ်းကိုးမီး play rather than being invisible there.
One Big 2 game is one `bet` row, so that report's **လက်ရေ** column counts a Big 2 game as one.

**Held up front.** When the cards come out, the most the game can cost a player is taken out of their
wallet — the entry money, and a whole hand never played, against every opponent where the table
settles all round. Nobody plays a hand they cannot pay for. What is left of the hold comes back with
the result in it when the game settles, and `big2_game_seats` keeps every figure: what was held, the
cards left, the penalty, the result and the fee.

## The house's bots

A table of two to four cannot be played alone, so **the house's own tables are kept filled**: a
player walking into one finds the other seats taken by bots and can start a game at once. Each bot
gives its seat up as the next player arrives, and at a full table of people there are none left —
four players, no bots. **A room a player opened has no bots in it at all**; the chair there is the
players' own.

Seats are therefore counted in **people**: a table of four holding one player and three bots has
three seats still to walk into (`people_count`, `bot_count` and `seats_left` on the lobby).

A bot **is the house**. What it puts into a game comes out of the house wallet and whatever it holds
when the game settles goes back there, so the house wins and loses exactly what its bots do and a
bot's wallet is nought between games. The house needs enough behind them to stake them: without it,
dealing is refused and says so.

How a bot plays (`src/services/big2-bot.js`): following a play it answers with the **cheapest thing
that beats it** — the weakest five-card hand of the ones that answer, a straight before a flush —
keeping its big cards for when they are needed, and passes when it holds nothing of that size that
can; leading, it plays the **cheapest play of the most cards it can make**: five, then three, then
two, then a single. It never spends a ၂ on a lead while anything else will do. A bot that only ever
led single cards would mean a player never got a pair, a triple or five of one suit to answer, and
so never got to play theirs — a play is answered only by its own size. Opening the game the ၃ ဒေါင့်
is in whatever it leads, as anybody must have it. It is a plain player, not a clever one — the bots are there to make a table
playable, and a player who sits down should be able to beat them. Their moves are taken whenever the
table is read, so a game between one player and three bots runs itself.

## A seat whose player has gone

A game is played out whatever happens to the people at the table. A bot stands in for a seat when

- its player has done nothing for **twenty seconds** (`turn_seconds`, the admin's to change) — a
  phone put down, a line dropped, an app closed, a player logged out; or
- its player **walks out of the game**, which ထွက်မည် allows mid-game.

The bot plays that hand as it plays its own, so nobody waits on an empty chair.

The game stays **theirs**: their stake was taken when the cards came out and their win or loss is
settled to them at the end, bot or no bot. The house is not on that side of it — standing in is not
the house playing, only the hand being finished.

**Asking is how a seat comes back.** The player's own screen says their seat is being played for and
offers **ပြန်ကစားမည်** (`POST /api/big2/games/:id/resume`), which stops the stand-in and gives them
the next move with a fresh window. Reading the table is *not* enough: a phone left on a table reads
the game every second and a half, so reading it is no proof that anybody is there — doing something
is. A player who has logged out or walked away never asks, and the bot plays their hand out.

**When the game ends, a seat that had to be stood in for leaves the table.** Its player was not
there, so they are settled their result and taken out of the room rather than dealt into the next
game. The house's own bots keep their seats — the table is theirs to hold.

## The tables

A table is opened by a player or by the admin, and anybody may walk into one with a free seat —
a table of two to four needs filling, so there are no invitations here.

- **A player's table** (`kind='private'`): opening it is how its owner sits down. They name what it
  is played for, inside the admin's ceilings, and the game there is started by them. They shut it
  when nobody is playing; it is never closed for standing empty.
- **The admin's table** (`kind='public'`): from the dashboard, **Game Room → ဘစ်ဂျူး (Big 2)**. The
  stakes are the house's and set exactly; anybody seated may start a game, and the house's bots hold
  the seats nobody is in. The admin shuts it.

A table's stakes are changed **between games only**: a game being played was dealt on the figures
its players were shown.

## What the admin sets

Dashboard → **Game Room → ဘစ်ဂျူး (Big 2)** (`GET`/`PUT /api/big2/settings`):

| Setting | What it does |
| --- | --- |
| ဖွင့်မည် (`enabled`) | Offers the game to players at all. Off, the player app's ဘစ်ဂျူး button says so. |
| ကဒ်တစ်ချပ် (`per_card`) | The rate a player's own table is offered, and `per_card_max` the most they may set. |
| ပွဲဝင်ကြေး (`base_stake`) | The entry money a table is offered, and `base_stake_max` its ceiling. |
| ငွေရှင်းစနစ် (`settle_all`) | ပတ်လှည့်ရှင်း or နိုင်သူသာ, as the default a table is opened with. |
| အကောက် (`fee_percent`) | The house's cut of the pot the winner collects. 5% by default. |
| အလှည့် အချိန် (`turn_seconds`) | How long a player has to play or pass before a bot stands in for their seat. Twenty seconds by default. |

## At the table

The player app's table is the ရှမ်းကိုးမီး one's twin — the same felt, the same gold, so the two games
look like two tables of one house (`online-mobile/lib/screens/big2_table.dart`). It turns the phone
on its side, because thirteen cards want the long edge of it.

On the felt: what the table is played for and the clock on whoever has the move; the other seats
round the edge, each with its name, the backs of its cards and a word on whether it has passed, the
seat on the move ringed in gold. The player's own thirteen cards lie along the bottom — **tap to
lift a card, tap again to put it back**.

The plays of the trick lie **side by side** in the middle, in the order they were made (`trick` on
the game view): the one that has to be beaten is the last of them, full size and ringed, and the
plays before it stay on the table smaller and dimmer rather than being covered over, each with the
name of whoever put it there. A play **slides in** as it lands, and the table gives it the click of
a card going down — whoever played it, the house's bots included. When everybody has passed the
trick is over and the middle clears for whoever leads the next one.

Under the cards, never over them, is the bar of buttons: **Pass** and **ချမည်**, **ပွဲစမည်** between
games, and a line saying whose turn it is or what the table is waiting for. Among them, on the
player's turn, are the **ဖဲရွေး** buttons: **၁ ချပ် · ၂ ချပ် · ၃ ချပ် · ၅ ချပ်**. Each lifts the hand's
*cheapest* play of its own size that answers the table, keeping the big cards back, and **a size the
hand cannot make a play of is not offered at all** — no pair in hand, no ၂ ချပ် button; a single on
the table, no ၅ ချပ် button, since only a single answers a single. The buttons only save the player
the picking: every play is still checked by the server when it is sent
(`online-mobile/lib/screens/big2_plays.dart`, and `must_include` on the game view carries the
၃ ဒေါင့် that an opening play has to hold).

Between games the middle of the table says what the last one did, seat by seat. The figures that do
not belong on the felt are behind the **ⓘ** drawer: what a card and the entry money cost, how the
table settles, every seat's points, the last game in full, and the way out of the table or out of a
room of one's own.

## The API

Players (every route needs the game switched on):

| Method | Path | What it does |
| --- | --- | --- |
| GET | `/api/big2/features` | Whether it is on, and what a table may be played for |
| GET | `/api/big2/rooms` | The lobby: every open table, with `joined` |
| POST | `/api/big2/rooms` | Open a table: `name`, `seats`, `per_card`, `base_stake`, `settle_all` |
| POST | `/api/big2/rooms/:id/join` `/leave` `/close` | Take a seat, give it up, shut your own table |
| GET | `/api/big2/rooms/:id/table` | The table: the room, who is at it, and the game as this player may see it |
| POST | `/api/big2/rooms/:id/start` | Deal a game |
| POST | `/api/big2/games/:id/play` | `{ "cards": [{ "rank": "3", "suit": "diamonds" }] }` |
| POST | `/api/big2/games/:id/pass` | Pass |
| POST | `/api/big2/games/:id/resume` | ပြန်ကစားမည်: take a seat back from the bot standing in for it |
| GET | `/api/big2/games/:id/result` | What a finished game did, seat by seat |

Admin: `GET`/`PUT /api/big2/settings`, and `GET`/`POST /api/big2/rooms-admin`,
`PATCH`/`POST …/:id/close` for the house's own tables.

`private_state` — the hands, the cards on the table and whose turn it is — is never served as it
stands. Each player is shown **their own cards and nothing but the count of everybody else's**.
