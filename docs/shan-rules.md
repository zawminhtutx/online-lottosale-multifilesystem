# ရှမ်းကိုးမီး — what the server settles on

The rules the server actually applies, so they can be read against the table. The code is in
`src/services/shan-cards.js` (points, comparison, multiplier), `shan-actions.js` (ဒို, draw / stand,
catch at three) and `shan-deal.js` (settlement).

## Points

Each card: A = 1, 2–9 = face value, 10 / J / Q / K = 0. The hand's points are the last digit of the
total, so 7 + 8 = 5 and K + J = 0.

## ဒို (a hand that stands as dealt)

A two-card hand of 8 or 9 points, or one of the agreed blackjacks — A+7 = 18, A+8 = 19, and
10/J/Q/K with 8 = 18 or with 9 = 19 — stands and cannot draw.

A hand that reaches 8 or 9 on its **third** card wins the same way, but **"ဒိုပြီ" is not announced**
for it: the shout belongs to a hand that was dealt that way.

### A banker's ဒို ends the hand

When the **banker** is dealt ဒို — 8, 9, or one of the agreed 18 / 19 pairs — the hand is over where
it stands. **Nobody draws against it**: a player who is not ဒို themselves has already lost, without
having to draw, and the banker settles the hand as it is. Every hand therefore **stands as it was
dealt**: the table offers no draw or stand (`hand.banker_do`), asking for a card is refused, and the
clock moves nobody — there is nothing left for a seat to decide. A banker who has already taken a third card is not this: that hand is played
out as usual. A banker (like a player) on **0–3 points must draw** a third card before the hand
settles — A+9 is 0 and is included.

## Who wins

1. A blackjack beats any other hand. Two blackjacks: the higher total (19 beats 18) — so **A+၇ (18)
   does not beat a ကုလားဖဲ with ၉ (19)**, and **A+၈ (19) does**, on the ace being the higher card of
   the two nineteens.
2. **၃လုံးတူ** (three of a kind) beats any plain points hand. Two trips: the higher cards, then suit.
3. Otherwise the higher points win.
4. **Equal points go to the shorter hand**: two cards beat three. ၁+၄ and ၁+၂+၂ are both five, and
   the two-card ၁+၄ takes it.
5. **Equal points and the same number of cards go to the better cards**:
   - the higher card wins, in the order **A, K, Q, J, 10, 9 … 2**; if the top cards match, the next
     ones decide;
   - all ranks equal: the higher **suit** wins — **စပိတ် (spade) › ဟက် (heart) › ဒေါင့် (diamond) › ညှင်း
     (club)**. It is the better card's suit that counts, not whether a hand holds a spade somewhere:
     ၂+၃ of ဒေါင့်/ညှင်း beats ၂+၃ of စပိတ်/ညှင်း because the three of ဒေါင့် outranks the three of ညှင်း.

   So ၁+၄ and ၂+၃ are both five, and ၁+၄ takes it; 4+4 and 5+3 are both eight, and 5+3 takes it on
   the five; 5♠+3♥ beats 5♦+3♣ on the suit. More points still win outright among plain hands —
   a three-card nine beats a two-card eight — but trips still beat that nine.

## What is paid

The stake times the winner's multiplier:

| The winning hand | Multiplier |
| --- | --- |
| Two cards of one suit (two spades, two hearts, two diamonds, two clubs) | **2×** |
| Two cards of one rank — a pair that stands: ၂+၂, ၃+၃, ၄+၄ (ဒို), ၇+၇, ၈+၈, ၉+၉ (ဒို) | **2×** |
| Two of one rank out of three after a draw (၈+၈+၅) | **2×** |
| Three cards of one suit (all three စပိတ်, or all three ဟက် …) | **3×** |
| Three of one rank — ၃လုံးတူ | **5×** |
| Anything else | 1× |

Those six are every pair that can stand as two cards: a pair worth less than four points (၅+၅, ၆+၆,
A+A, and a pair of ၁၀/J/Q/K) has to draw a third card, and then a remaining pair still pays 2× (or
trips 5× / three-suit 3×). A pair is never of one suit — each physical card exists once — so suit
and rank readings never stack. The most any hand pays is **5×**, which is what every bet reserves
up front.

A player's winnings are capped by what the banker's bankroll can pay, and the house fee is taken off
the profit (ရှမ်းကိုးမီး Settings → အကောက်နှုန်း).

## A game is five hands

A banker's turn ends on one of two things, whichever comes first:

- **Five hands.** The table shows the count — **လက် 1 / ၅ … လက် 5 / ၅** — and when the fifth hand
  settles the turn is closed there and then, however much is left in the bankroll.
- **The bankroll reaching nought.** A banker plays on while there is anything left at all, player
  banker and bot alike: a bankroll too small for the minimum bet is still a bankroll, and the next
  hand is banked with it. A win worth more than what is left is paid out of what is there — the
  bankroll never goes below nought — so the last hand of a broke banker can pay less than the full
  odds. The stake a player must put up does not change with it: the minimum is a tenth of the
  bankroll the turn **opened** with.

The next game starts on the clock's next pass (it runs every second), with whoever is in the room at
that moment: a player who joined while the last hand was running sat that hand out and plays from
the new game's first hand. In a room the admin set to **Bot တစ်ဦးတည်း ဒိုင်** the bot banks every game,
so the next one starts straight away; in an **အလှည့်ကျ ဒိုင်** room the seat passes round, and a human
banker's game starts when that player takes the seat. A room a player opened is always the players'
own rotation, with no bot in it at all.

## Turning the game on and off

The **Game Room** page holds one switch for the game itself (dashboard sidebar and the admin app's
own Game Room tile alike). Turning it off takes the game's routes and its clock away, so it is
**refused while a hand is in play or a stake is still held** — the switch says which it is rather
than failing quietly. Settled hands and a paused banker turn are fine: they pick up where they left
off when the game is turned back on, and so is a hand still waiting for its first bet: it holds
nothing, so it never stands in the way (one left behind by a clock that stopped would otherwise
hold the game open for good) and it is settled away as the game shuts.

`SHAN_ONLINE_GAME=1` in the server's environment holds the game open regardless; the switch then
says so and cannot close it.

## Two kinds of room

**A player's own room is private.** They open it, the hours are charged to them, and the only way in
is an invitation — which **only the player whose room it is** may send (`POST /api/shan/rooms/:id/invites`).
A guest at somebody else's table cannot invite anyone, and a player with no room of their own has no
one to invite. The room stays its owner's for as long as it is open: stepping out for a moment hands
nobody else their room, or the right to ask people to it.

**No bot plays in it**, as banker or as the seat opposite: the house bot banks the house's own rooms
only. The player who opened it **takes the chair themselves**, with a stake of their own choosing
(the **ဒိုင်လုပ်မည်** button and its keypad — at least 50 points), and the chair then goes round the
players in the room, however few of them there are.

**An empty room is not a closed room.** It stands for the hours it was paid for, whether anybody is
sitting in it or not, so the player who opened it and the friends they asked keep it on their Room
list through an empty moment: the row says *ထဲတွင် မရှိပါ — ဝင်ရန် နှိပ်ပါ* when their seat is not
taken, and walking in takes it back (`POST /api/shan/rooms/:id/join`, for the owner and for anybody
who was asked and said yes). Only the room's own clock running out, or its owner shutting it
(**Room ဖျက်မည်**), ends it — and when it does end, everyone still at the table is taken out of it
within the second rather than left on a screen that can no longer be read.
The owner invites from the room list or from the table itself (the **ကစားသမား ဖိတ်မည်** button, which
nobody else is shown). One sheet offers two ways to name the player: **type their username** and
send it, or **tap one of the players online now** — the sheet lists them, leaving out whoever is
already seated, and typing narrows that list as well. A typed name reaches somebody who is offline
and somebody the owner has never played with; the body carries `username` or `user_id`, exactly one
of the two, and the name is matched whole with letter case ignored. The player who was asked sees
that room in their own Room list, named, with who asked them and the two answers on it.

Its clock runs from the moment it opens: the room list and the table both count down to when the
hours run out, red in the last five minutes (`time_left_ms` on `GET /api/shan/rooms` and on the room
itself). A free room — hour price 0 — carries `null` and says *အချိန် ကန့်သတ်မရှိ* instead.

**A room the admin opens is public**: anybody walks in, with no invitation and no rent
(Admin dashboard → **Game Room** → *ကစားခန်းများ*, a page of its own holding the
list, a **ခန်းအသစ်** button above it and **ပြင်** / **ဖျက်** on each row; the admin app's **Game
Room** screen carries the same, and `GET /api/shan/lobby` is what the players are offered). A public room carries a type:

| Type | What the banker puts up |
| --- | --- |
| **ရိုးရိုး** (normal) | The admin's figure, exactly — for every banker, the house bot included. One room, one size of game, and the minimum bet is a tenth of it. |
| **VIP** | Whoever takes the chair names their own bankroll, as in a player's own room — and may add to it while their turn runs. |

…and says who banks it, which used to be one switch for the whole system:

| Banker mode | Who takes the chair |
| --- | --- |
| **အလှည့်ကျ ဒိုင်** (`rotation`) | The players in the room, by turn. The house bot takes it only while there are fewer than three of them. |
| **Bot တစ်ဦးတည်း ဒိုင်** (`bot_only`) | The house bot banks every game in this room, however many players are in. |

A room's type, the figure a normal room fixes, and who banks it are changed **between games only**:
a turn being played was opened on the figures the players were shown. Shutting a public room is refused while a
hand is being played or a stake is held; otherwise everyone in it is shown out, a bot turn is closed
so the house gets its bankroll back, and the room leaves the lobby.

The one room the game opens by itself when the first player walks in is a public VIP room, which is
what it has always been.

## Renting a room

A room is rented by the hour. The admin sets the price (Game Room → **Room ဖွင့်ခ**):
points an hour, and how many hours a player may buy at once. A price of **0** leaves rooms free and
without a clock, which is how they worked before.

Opening a room charges the hours to the opener's game points up front (`game_point_transactions`
type `room`) and stamps the room with when the time runs out. Every player at the table sees the
timer, which turns red in the last five minutes.

When the time is up the room closes **at a safe moment**: a hand in play is always finished first, so
no stake is lost to the clock. No new hand or banker's turn starts on borrowed time. Closing ends
the banker's turn — a human banker's bankroll goes back, less the usual profit fee — empties the
room and cancels its pending invitations. The public room is never closed this way.

## Money and points, both ways, at the table

The game room's menu holds the whole exchange, so neither direction costs a player their seat:

**ငွေ → ပွိုင့် ဝယ်မည်** buys points out of the lottery wallet at 100 Ks a point. The cost is on the
screen before the player confirms, and the button stays dead while it is more than the wallet holds:
lottery credit is never spendable on points, so an unlimited wallet buys only what it actually has.
The purchase carries a request id, so a tap that times out and is tried again buys the points once.

**ကဒ်ဖြင့် ပွိုင့်ဖြည့်မည်** loads a printed game point card at the table: the card's QR read with
the camera or out of a picture of the card, or the code typed in by hand (docs/game-point-cards.md).
Redeeming moves no Ks — the card was paid for at the counter — and a code is only ever redeemed once.

Buying and loading a card are on **Game point wallet** as well, for a player who is not at a table.

**ပွိုင့် → ငွေ ပြန်လဲမည်**. Points return to the lottery wallet at the rate they
were bought at, 100 Ks a point, less the cash-out fee the admin sets (**5%** by default). The player
is shown the fee and the exact amount they will receive before they confirm, and the reply repeats
both. Each cash-out carries a request id, so a retry pays once.

## What the phone reads, and how often

The table and the cards are drawn by the app itself — a gradient, a border and the suit on a white
rectangle — so nothing but JSON ever crosses the line, and a card costs no request at all. What the
line carries is the table's state, and the room asks for it on two clocks:

- **Every second, while a hand is being bet on or played**: the table view alone
  (`GET /api/shan/rooms/:id/game`), which also carries the viewer's own points and the cash-out fee.
- **Every five seconds**: the room itself (who is seated, their points, how long the room has left)
  and the signed-in account, which change at a human pace.

That is one request a second at a live table. It was four: the table, the room, the game point
wallet and the account, all on the one-second tick.

While a request is out longer than about a second, or the line has dropped altogether, the app says
so over whatever screen is open (**Internet မရှိပါ — ပြန်ချိတ်နေသည်…**) with a loading circle, and
goes back to normal by itself the moment an answer arrives. The screen keeps its last good view
throughout: a dropped line must never look like a frozen game.

## What the banker has left

The table is shown **မတည်ကျန်** — the bankroll the banker has left to pay with — beside their name,
for the house bot and a player banker alike (`turn.remaining_bankroll`). It starts at the bankroll
the turn opened with, moves with every settled hand, and is what the turn ends on: at nought the
banker is done and the seat goes round, five hands or not. The deck and the hands still in play
remain the server's own.

### Putting more in — မတည်ငွေ ထပ်ထည့်

A player banking a room where the banker names their own stake — a VIP public room, or a player's
own private room — may put more on the bankroll without leaving the chair: the **မတည်ထပ်ထည့်** button
over the table and in the room drawer, at least 50 points a time
(`POST /api/shan/turns/:turnId/bankroll { "points": n }`; the turn carries `can_top_up` for whoever
may). It is allowed at any point in the turn, a hand in play included, because more money behind the
table only ever means a win can be paid in full.

Two things a top-up does not touch:

- **the bettors' stake.** The minimum bet stays a tenth of the bankroll the turn *opened* with, the
  figure the players were shown when they sat down;
- **the banker's own money.** What was added is remembered (`topped_up`, `turn.topped_up` on the
  table), and closing the turn measures the profit against everything the banker put in, so the
  profit fee is charged on winnings alone.

A ရိုးရိုး public room has nothing to add to: the admin's figure is the figure there, the same for
every banker, and the server refuses a top-up in one.

## The betting window

**Every seat in, and the cards come out two seconds later.** Nobody waits out a window there is
nothing left to wait for: once each seat that can stake has staked, the hand is dealt two seconds
after the last chip lands, however much of the window was still to run. The seats not waited for are
the banker's own, one whose player is away, and one told to wait for the next hand.

The window the admin sets (Game Room → **လောင်းကြေး ထည့်ရမယ့် အချိန်**, 5–180 seconds, 30 by default
— `shan_bet_seconds`) is therefore the **longest** a hand waits, for the seats that have not staked.
The table shows when it ends, and the clock acts on it:

- A seat that has staked nothing by then **sits the hand out**: the deal only seats held bets, so the
  hand plays on with whoever staked. That seat keeps its place and can bet on the next hand.
- A lone player who stakes nothing has no hand to be dealt at all, so the **game stops there**: the
  bot's turn is closed, its empty hand settled away, and the seat emptied. The room stays open for
  whoever comes next, and coming back into it is what earns another game. This is a rule about the
  **bot's** table, so it is the house's rooms it applies to — a player's own room has no bot in it
  and nothing to stop, and a room with an invitation still pending is in any case left exactly as it
  is: the owner is waiting on an answer rather than idling.

Both bankers deal on the same rule: the bot deals the hand, and a human banker who has not dealt by
then has it dealt for them (they keep the seat — only sitting on their hands once the cards are out
hands the chair to the house).

**Between hands**: the cards are collected and the next hand opens **two seconds** later
(Game Room → **လက်နှစ်လက်အကြား အချိန်**, 1–120 seconds, 2 by default — `shan_next_hand_seconds`).

## A table of six, and who waits for whom

A room seats **six**: six players, or five beside the house bot when it takes a seat opposite a
human banker. A bot *banker* deals from the dealer's chair and costs nobody a place. The seventh to
arrive is turned away rather than seated where the table cannot show them.

Nobody is allowed to hold the table up, and every wait below is the same **move window** the admin
sets (Game Room → **အလှည့် တစ်ခု အချိန်**, 5–120 seconds, 30 by default):

- A **player** who does not draw or stand in time has the least intrusive legal move made for them
  (stand where allowed, otherwise draw).
- A **banker** who does not deal has the hand dealt for them when betting closes; one who does not
  play their own hand once every player has finished has the house take the chair — the same path a
  disconnected banker takes, so their bankroll goes back less the usual fee and the turn closes.
- A **next banker** who never sits down holds the seat only for that window; then the house banks
  the game and the rotation carries on past them.

The pause between a hand settling and the next being dealt is its own setting (**လက်နှစ်လက်အကြား
အချိန်**, 25 seconds by default). A hand keeps the window it was dealt with, so changing the
setting never cuts a move already under way.

## Seats that cannot act

A seat whose bet is no longer held — refunded, or settled by a catch at three — is closed and the
hand moves on. A player who goes offline is given fifteen seconds, then the least intrusive legal
action is taken for them (stand where allowed, otherwise draw); a hand played out that way settles
without the pause that lets a present player see their card.
