# Shan local testing

This setup creates a new disposable SQLite database, listens only on 127.0.0.1,
and enables unfinished game actions for local testing. Do not use a real or
production database. The test server refuses an existing database path.

In PowerShell, from the repository root:

```powershell
$testDir = Join-Path $env:TEMP ('shan-local-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $testDir
node scripts/shan-local-server.mjs (Join-Path $testDir 'shan.db') 32157
```

Leave that terminal running. The server creates `localadmin`, `localmaster`,
`localagent`, `localplayer1` and `localplayer2` with password `localtest123`; each test player receives
100,000 units of test balance. No real money is involved.
The new local database also starts with 100,000 units in a separate test
house wallet. The admin test account can change it from Shan Settings. Bot
banker bankrolls and bot player reserves are held from this wallet; settlement
returns the unused funds and records fees in the house ledger. A bet is
accepted only if the banker can cover the maximum possible payout of every
held bet. At the end of a hand a banker turn closes early if the remaining
bankroll cannot cover even the minimum bet at the maximum multiplier.
In the public room, a bot banker deals 30 seconds after the first bet when
several people are present; a lone player's first bet is dealt immediately.
After settlement the bot waits for the card and payout replay before opening
the next hand. A server restart gives betting a fresh 30-second window.
If a player disconnects after the cards are dealt, the local server waits
15 seconds after absence is detected, then stands when the rules allow it or draws when required.
Reconnecting clears that timer; a server restart starts a fresh grace period.

For an Android emulator, build the user app with:

Game points are separate from the 2D/3D balance. Buy points from the Shan room
menu at 100 currency units per point; reverse exchange is not supported. Game
bets, reserves, banker bankrolls and game payouts use points only. The bot
house wallet also uses points. The disposable local test account starts with
virtual lottery funds but must purchase points before playing.

The bot and human banker bankroll minimum is 50 points. The admin sets the
bot bankroll and the minimum wager percentage (default 10%): for example,
50 points at 10% makes the minimum wager 5 points. Fractional minimums round
up to a whole point. Rates are fixed for each banker turn and apply to new turns
after a change. Each player must have three times the wager available as reserve.

Migration 034 deliberately fails if an old-unit banker turn or held bet exists,
or if the old house wallet is nonzero. Before any future deployment, reconcile
and close all old games, reconcile and empty the old-unit house wallet, and
back up the database. Do not reinterpret its old balance as points. Fund the
house wallet in points after the upgrade. Migration 035 updates the banker
minimum and must run while the application is stopped. These migrations have only been run on
isolated local databases so far.

```powershell
cd online-mobile
flutter build apk --debug --dart-define=API_URL=http://10.0.2.2:32157 --dart-define=SHAN_LOCAL_GAME=true
```

The login screen server setting must also point to that local address if an
older address is saved. The admin app may use the same local server address.
`10.0.2.2` is the Android emulator's host alias, not a physical phone address.

The local database and its house balance are disposable test data. Local mode
is gated off for production or remote databases. Never deploy this test
configuration or use its credentials for a real service.

The online game is disabled unless `SHAN_ONLINE_GAME=1` and database migration
033 is present. Do not enable or deploy it until the migration, real house
funding, recovery, and release process have been reviewed and verified.
The working-tree base commit observed during this work is
`b1846b194f71c4ef89a5172c79a26fac6329cd55`; the workspace also contained
uncommitted changes, so that commit alone does not capture the whole starting
working tree. Code rollback does not reverse wallet transactions or database
migrations. Do not reset the working tree or change an online database without
a separately verified backup and the user's release approval.
