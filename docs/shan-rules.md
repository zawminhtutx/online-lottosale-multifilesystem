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

## Who wins

1. A blackjack beats any plain hand. Two blackjacks: the higher total (19 beats 18).
2. Otherwise the higher points win.
3. **Equal points go to the better cards**, whether a hand holds two or three of them — the number
   of cards is never itself a reason to win:
   - the higher card wins, in the order **A, K, Q, J, 10, 9 … 2**; if the top cards match, the next
     ones decide;
   - all ranks equal: the higher **suit** wins — **စပိတ် (spade) › ဟက် (heart) › ဒေါင့် (diamond) › ညှင်း
     (club)**.

   So 4+4 and 5+3 are both eight, and 5+3 takes it on the five. 5♠+3♥ beats 5♦+3♣ on the suit.

## What is paid

The stake times the winner's multiplier:

| The winning hand | Multiplier |
| --- | --- |
| Two cards of one suit (two spades, two hearts, two diamonds, two clubs) | **2×** |
| Two cards of one rank — a pair that stands: ၂+၂, ၃+၃, ၄+၄ (ဒို), ၇+၇, ၈+၈, ၉+၉ (ဒို) | **2×** |
| Three cards of one suit, or three of one rank | **3×** |
| Anything else — two of one rank out of three included (၈+၈+၅) | 1× |

Those six are every pair that can stand: a pair worth less than four points (၅+၅, ၆+၆, A+A, and a
pair of ၁၀/J/Q/K) has to draw a third card, and the whole hand then has to be of one rank or one
suit to pay more than 1×. A pair is never of one suit — each physical card exists once — so the two
2× readings can never both apply, and the most any hand pays is 3×, which is what every bet
reserves up front.

A player's winnings are capped by what the banker's bankroll can pay, and the house fee is taken off
the profit (ရှမ်းကိုးမီး Settings → အကောက်နှုန်း).

## A game is five hands

A banker's turn runs for five hands, or ends earlier if the bankroll can no longer cover the minimum
bet. The table shows the count — **လက် 1 / ၅ … လက် 5 / ၅** — and when the fifth hand settles the turn
is closed there and then.

The next game starts on the clock's next pass (it runs every second), with whoever is in the room at
that moment: a player who joined while the last hand was running sat that hand out and plays from
the new game's first hand. In **Bot တစ်ဦးတည်း ဒိုင်** mode the bot banks every game, so the next one
starts straight away; in **အလှည့်ကျ ဒိုင်** mode the seat passes round, and a human banker's game starts
when that player takes the seat.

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

## The betting window

A hand takes bets for as long as the admin set (Game Room → **လောင်းကြေး ထည့်ရမယ့် အချိန်**, 5–180
seconds, 30 by default — `shan_bet_seconds`). The table shows when it ends, and the clock acts on it:

- A seat that has staked nothing by then **sits the hand out**: the deal only seats held bets, so the
  hand plays on with whoever staked. That seat keeps its place and can bet on the next hand.
- A lone player who stakes nothing has no hand to be dealt at all, so the **game stops there**: the
  bot's turn is closed, its empty hand settled away, and the seat emptied. A private room is closed
  with it; the public room stays open. Coming back into the room is what earns another game.
- Once a stake is in, the deal follows it rather than the hand's own clock (a single player in the
  public room is dealt to in three seconds), so a late bet is never cut short.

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
