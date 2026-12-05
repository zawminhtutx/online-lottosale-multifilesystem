# Socket.IO presence integration template

`shan-socketio-presence.js` is an isolated integration template, not connected to this application's `ws` server. It assumes one Node process owns all presence and room mutations. Do not run the startup reset in a multi-instance deployment: another instance may have live sockets. Use shared leases, fencing and a distributed adapter instead.

Install and configure Socket.IO separately; authenticate before the connection handler, derive `socket.data.userId` from the verified identity, and run `await presence.startup()` before listening for connections:

```js
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import { createShanPresence, socketIoHeartbeat } from './shan-socketio-presence.js';

const httpServer = createServer(app); // supply your Express app
const io = new Server(httpServer, socketIoHeartbeat);
io.use(authenticateSocket); // verify token; set socket.data.userId
const presence = createShanPresence({ io, db, rooms }); // supply libsql client and adapter
await presence.startup();
presence.attach();
httpServer.listen(3000);
```

The `users.is_online` and `users.last_seen` columns are placeholders: migrate or adapt to your actual schema. Do not run this against production before implementation and verification.

The room adapter is required and must implement these operations with durable, transactional, idempotent state and per-room coordination:

* `restorePlayer({ userId, socket, isOnline })`: verify membership, cancel pending room actions, clear the disconnected flag, and return `{ roomId, playerView }`, or `null`. Never expose another player's hidden cards or the deck.
* `disconnectPlayer({ userId, isOnline, standDelayMs, io })`: under the same room lock, recheck `isOnline()` immediately before mutation. In betting/waiting, remove the seat and atomically release/refund eligible stakes, then emit `player_left` to `shan:<roomId>` only after commit. For an active round, persist the disconnected flag and schedule a durable, rechecked auto-action when their turn arrives; settle normally and remove the seat after settlement. Handle the banker through a durable takeover/settlement workflow before rotating or closing. Broadcast only after successful commit and make retries safe.
* `recoverAfterRestart()`: reconcile persisted room membership, held wagers, timeouts and incomplete settlement; no in-memory timer survives a restart.

An auto-stand must comply with the actual rules. This repository requires drawing below four points and requires drawing A+9, so blindly standing on two cards would violate its rules. The existing player's timeout now uses 15 seconds after room absence is detected; the human banker also uses 15 seconds, settles the current hand and receives the remaining bankroll after the normal profit fee. This template is not connected to those existing workers.

`pingInterval` and `pingTimeout` detect a lost connection; the 15-second grace period begins only after Socket.IO emits `disconnect`, so total time since app termination can exceed 15 seconds. DB failures are retried for disconnect cleanup; connection setup failures disconnect the socket rather than reporting a false successful restore. Durable job recovery, monitoring, authentication, transaction boundaries and load/failure testing remain necessary before production.
