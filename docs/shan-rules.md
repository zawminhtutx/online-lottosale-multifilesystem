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

## Seats that cannot act

A seat whose bet is no longer held — refunded, or settled by a catch at three — is closed and the
hand moves on. A player who goes offline is given fifteen seconds, then the least intrusive legal
action is taken for them (stand where allowed, otherwise draw); a hand played out that way settles
without the pause that lets a present player see their card.
