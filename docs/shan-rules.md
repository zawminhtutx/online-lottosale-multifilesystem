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
| Three cards of one suit | **3×** |
| Anything else | 1× |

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

ရှမ်းကိုးမီး Settings holds one switch for the game itself (dashboard and admin app alike). Turning it
off takes the game's routes and its clock away, so it is **refused while a hand is in play or a
stake is still held** — the switch says which it is rather than failing quietly. Settled hands and a
paused banker turn are fine: they pick up where they left off when the game is turned back on.

`SHAN_ONLINE_GAME=1` in the server's environment holds the game open regardless; the switch then
says so and cannot close it.

## Renting a room

A room is rented by the hour. The admin sets the price (ရှမ်းကိုးမီး Settings → **Room ဖွင့်ခ**):
points an hour, and how many hours a player may buy at once. A price of **0** leaves rooms free and
without a clock, which is how they worked before.

Opening a room charges the hours to the opener's game points up front (`game_point_transactions`
type `room`) and stamps the room with when the time runs out. Every player at the table sees the
timer, which turns red in the last five minutes.

When the time is up the room closes **at a safe moment**: a hand in play is always finished first, so
no stake is lost to the clock. No new hand or banker's turn starts on borrowed time. Closing ends
the banker's turn — a human banker's bankroll goes back, less the usual profit fee — empties the
room and cancels its pending invitations. The public room is never closed this way.

## Points back to money

In the game room: **ပွိုင့် → ငွေ ပြန်လဲမည်**. Points return to the lottery wallet at the rate they
were bought at, 100 Ks a point, less the cash-out fee the admin sets (**5%** by default). The player
is shown the fee and the exact amount they will receive before they confirm, and the reply repeats
both. Each cash-out carries a request id, so a retry pays once.

## Seats that cannot act

A seat whose bet is no longer held — refunded, or settled by a catch at three — is closed and the
hand moves on. A player who goes offline is given fifteen seconds, then the least intrusive legal
action is taken for them (stand where allowed, otherwise draw); a hand played out that way settles
without the pause that lets a present player see their card.
