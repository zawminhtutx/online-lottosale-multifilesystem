# Game point cards (ဂိမ်းပွိုင့် ကဒ်)

A game point card is a prepaid card the admin — or a master the admin has switched on — prints and
sells for cash. The card carries a code and a QR of that same code.

The buyer loads the points in the user app: **QR ဖတ်မည်** reads the card with the camera, or reads it
out of a picture already on the phone (a screenshot of the card, or a photo the seller sent in a
chat), and the code can still be typed off the card by hand.

The camera view is framed: a square window with the picture around it dimmed and a bracket at each
corner. The reader looks **inside the frame only**, so a card held in the window is read and a QR
elsewhere in the shot — a poster behind the table, another card on it — is left alone.

The QR also goes out as an image: the dashboard shares or saves the PNG, and the admin app hands it
to the phone's share sheet (Viber, Messenger, mail). The admin app reads a QR too — scanning a card
a customer brings looks it up, so its state (unsold, used, cancelled) can be checked without typing
the code.

The code is the whole secret — 12 characters from an alphabet with no look-alikes (no `0`/`O`,
`1`/`I`/`L`, `U`), written as `GP-XXXX-XXXX-XXXX`. A printed sheet is therefore money: keep it like
cash, and cancel any card that goes missing.

## Before the first run

The cards live in their own table (migration 036), and a master's right to sell them is a column on
the account (migration 037). Run the migrations once against the live database while the app is
stopped:

```
npm run migrate
```

The game point wallet must be enabled (`settings.game_points_enabled = '1'`, migration 034 sets it);
without it the card endpoints answer 404.

## Who may sell

The admin always. A master only while the admin has switched it on, in the admin's own settings:

- Dashboard → **ရှမ်းကိုးမီး Settings** → *ဂိမ်းပွိုင့် ကဒ် ထုတ်ရောင်းခွင့်*: a master per row, *ခွင့်ပြု* / *ပိတ်*.
- Admin app → the **ရှမ်းကိုးမီး Bot Settings** screen (the ♠ button on the home screen) → the same
  switches.
- The same switch is also on the master's account: dashboard → **Masters** → the **Game point
  cards** column, and admin app → **Masters** → the account's QR switch or its page.

A seller sees and cancels only the cards it printed itself; the admin sees every card and can read
one seller's stock with the **All sellers** filter. Switching a master off stops new runs and leaves
the cards it already sold working, so nothing a buyer is holding breaks.

## Printing and selling

Admin dashboard → **Wallet report**'s neighbour in the sidebar, **Game point cards**
(`#/game-point-vouchers`), or the admin app's **ဂိမ်းပွိုင့် ကဒ်** tile.

1. *Print new cards*: points per card, how many (up to 200 in one run), the selling price to print
   on the card, a batch label (e.g. `DEC-A`) and an optional expiry date.
2. The run comes back with its codes and QR images. **Print this list** lays the cards out three to a
   row for cutting up; the newest 120 cards of a filtered list are printed at a time.
3. Sell the card at the counter. Nothing is recorded as sold until the buyer redeems it — the list's
   "Unsold value" is what is still out there at the printed price.
4. To send a card to a buyer instead of handing it over: **Send image** (dashboard) or **QR ပုံ ပို့**
   (admin app) shares the QR as a PNG; the admin app can also send a whole run's images at once.
   Where the browser has no share sheet the dashboard saves the PNG so it can be attached by hand.
5. A spoiled or missing card: **Cancel**. It can never be redeemed afterwards. A card that has
   already been used cannot be cancelled, because its points are in a wallet.

A batch can be reprinted at any time: filter by the batch and print the list again.

## Redeeming

User app → **Game point wallet** → *ဂိမ်းပွိုင့် ကဒ်ဖြင့် ဖြည့်မည်*: **QR ဖတ်မည်** (camera, or a
picture of the card) redeems the card as soon as it is read; the code can also be pasted or typed.
The points land in the game point wallet straight away.

The same card is also loaded **inside the game room** — the room's menu → *ကဒ်ဖြင့် ပွိုင့်ဖြည့်မည်*,
with the same camera, the same picture and the same typed code — so a player who runs dry mid-game
does not have to leave the table and lose their seat to load a card.

- A code can be redeemed once. A second attempt is refused with "already been used", for the same
  buyer and for anyone else holding the same code.
- Cancelled and expired cards are refused, each with its own message.
- The attempt is rate limited per address (12 a minute) on top of the code's own 60 bits.
- Redeeming moves no Ks: the card was already paid for in cash. The wallet entry is of type
  `voucher` and names the card.

## Points back to money

A player exchanges points back into their 2D/3D wallet from the player app's **Game point wallet**
screen — *ပွိုင့် → ငွေ ပြန်လဲမည်*, beside buying points and loading a card — and from inside a game
room, which is where it used to be only. Both post `POST /api/game-wallet/cashout`. A point is worth
what it was bought for, and the admin's cash-out fee (ရှမ်းကိုးမီး Settings) is taken off what the
player is paid, never off the points: the screen says the gross, the fee and what will arrive before
they confirm, and says it again in what comes back.

## The money report

Admin dashboard → **ဂိမ်းပွိုင့် ငွေစာရင်း** (`#/wallet-report`), or the admin app's tile of the same
name, reads the **game point wallet only** — the lottery wallet in Ks is the Wallet page's business
and is not in here.

The list holds only what sits **below the reader**: the admin reads every player in the system, a
master its own agents and their users, an agent its own users. Nobody's own account is a row of
their report.

Every player below is listed, played or not, with the master and agent the account hangs under:
points held, staked, won, refunded, and the account's own win or loss. That win or loss is the game's own
result (stakes + winnings + refunds); points bought with Ks and points loaded off a card are shown
beside it and never counted as winnings. *ကစားဖူးသူများသာ* narrows the list to the accounts that have
played, and the totals say how far the players are up or down together — the house stands on the
other side of that figure.

## What is recorded

`game_point_vouchers` is the audit trail: who printed the card and when, its batch, price and
expiry, and who redeemed it and when. Printing a run and cancelling a card are also written to
`audit_logs` (`game_point_voucher.create`, `game_point_voucher.void`).

## API

The card endpoints are for the admin and a switched-on master (`users.point_card_access`), and a
master is scoped to its own cards; redeeming is for the account loading the points. The admin grants
the right with `PATCH /api/users/:id { "point_card_access": true }`.

| Method | Path | What it does |
| --- | --- | --- |
| POST | `/api/game-point-vouchers` | Prints a run: `points`, `quantity`, optional `price`, `batch`, `note`, `expires_at`. Returns the cards with their QR as data URLs. |
| GET | `/api/game-point-vouchers` | The stock with totals, batch labels and sellers. Filters: `status`, `batch`, `search`, `created_by` (admin), `from`, `to`, `limit`, `include_qr`. |
| GET | `/api/game-point-vouchers/:id` | One card with a larger QR. |
| GET | `/api/game-point-vouchers/:id/qr.png` | The QR as a PNG (`size` 120–1024), for printing or sharing. |
| POST | `/api/game-point-vouchers/:id/void` | Cancels an unsold card. |
| POST | `/api/game-wallet/redeem` | `code` + `request_id`; credits the points once. |

Scanning uses `mobile_scanner`, and reading a QR out of a picture uses `image_picker`; both apps
declare the camera permission, and a phone that refuses the camera can still read a picture. The
frame drawn over the picture is there to aim by: the reader is given every code it sees, and the
biggest of them is taken as the one being held up. It is **not** passed as the plugin's
`scanWindow`, which wants every corner of the code inside the frame and so loses the reading of a
card held close — which is what stopped the player app reading cards at all.

## Not built yet

- **Printing cards on the Bluetooth thermal printer.** The sheet prints from the dashboard; the
  admin app shows, shares and scans a card but does not send it to the slip printer.
- **Agents selling cards.** The right is handed to masters only; an agent sells nothing.
- **Charging the seller for what it prints.** A master's run costs it nothing today: the points come
  out of the house's authority, and what the master owes for the cards it sells is settled outside
  the system. `game_point_vouchers.created_by` and the `price` on each card are what a settlement
  would be read from.
