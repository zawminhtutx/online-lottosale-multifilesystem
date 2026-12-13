import express from 'express';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import helmet from 'helmet';
import { isAllowedOrigin } from './config.js';
import { all, db } from './db.js';
import { authenticate } from './auth.js';
import { errorHandler, notFound } from './errors.js';
import { router as authRoutes } from './routes/auth.js';
import { router as userRoutes } from './routes/users.js';
import { router as walletRoutes } from './routes/wallet.js';
import { router as walletRequestRoutes } from './routes/wallet-requests.js';
import { router as slipCancelRequestRoutes } from './routes/slip-cancel-requests.js';
import { router as salesDataRoutes } from './routes/sales-data.js';
import { router as termRoutes } from './routes/terms.js';
import { router as termFolderRoutes } from './routes/term-folders.js';
import { router as ticketRoutes } from './routes/tickets.js';
import { router as reportRoutes } from './routes/reports.js';
import { router as prizeRoutes } from './routes/prizes.js';
import { router as settingsRoutes } from './routes/settings.js';
import { router as aiRoutes } from './routes/ai.js';
import { router as masterSettingsRoutes } from './routes/master-settings.js';
import { router as shanPresenceRoutes } from './routes/shan-presence.js';
import { router as shanRoomRoutes } from './routes/shan-rooms.js';
import { router as big2Routes } from './routes/big2.js';
import { router as boogyiRoutes } from './routes/boogyi.js';
import { router as russianRoutes } from './routes/russian.js';
import { router as myanmarRummyRoutes } from './routes/myanmar-rummy.js';
import { router as privateRoomRentRoutes } from './routes/private-room-rent.js';
import { router as adminGameRoomsRoutes } from './routes/admin-game-rooms.js';
import { router as shanPublicRoomRoutes } from './routes/shan-public-rooms.js';
import { router as shanSettingsRoutes } from './routes/shan-settings.js';
import { router as shanGameViewRoutes } from './routes/shan-game-view.js';
import { router as shanGameRoutes } from './routes/shan-game.js';
import { router as shanLocalGameRoutes } from './routes/shan-local-game.js';
import { router as gameWalletRoutes } from './routes/game-wallet.js';
import { router as gamePointVoucherRoutes } from './routes/game-point-vouchers.js';
import { onlineShanEnabled } from './services/shan-online-public.js';
import { localShanRoomPresenceEnabled, renewShanPresence } from './services/shan-online-presence.js';

export const app = express();

app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      // The online web app may print through the POS server running on the same machine.
      // (data: — the slip renderer turns its canvas image into a Blob with fetch(dataUrl).)
      connectSrc: ["'self'", 'data:', 'http://localhost:*', 'http://127.0.0.1:*'],
      imgSrc: ["'self'", 'data:', 'blob:'], // slip previews (URL.createObjectURL)
      // Vite inlines the small entry sounds as data: URLs.
      mediaSrc: ["'self'", 'data:'],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'self'"],
    },
  },
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  frameguard: { action: 'sameorigin' },
  hsts: { maxAge: 15552000, includeSubDomains: true },
}));
app.use((req, res, next) => {
  cors({
    origin: (origin, cb) => cb(null, isAllowedOrigin(origin, req)),
    allowedHeaders: ['Content-Type', 'Authorization'],
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    maxAge: 600,
  })(req, res, next);
});
app.use((req, res, next) => {
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  if (isAllowedOrigin(req.get('origin'), req)) return next();
  res.status(403).json({ error: 'Origin not allowed' });
});
// A master logo is a data URL. 200kb dropped a normal photo (the file check allowed 350 KB,
// and base64 is larger than the file), so the save never stored a picture for the master list.
app.use(express.json({ limit: '1mb' }));

const publicDir = (name) => express.static(fileURLToPath(new URL(`../public/${name}`, import.meta.url)));
app.use('/common', publicDir('common'));
app.use('/admin', publicDir('admin'));
app.use('/agent', publicDir('agent'));

// Online web app for users (online-web/, built to online-web/dist) at the site root.
const onlineWebDir = fileURLToPath(new URL('../online-web/dist', import.meta.url));
const onlineWebIndex = fileURLToPath(new URL('../online-web/dist/index.html', import.meta.url));
app.use(express.static(onlineWebDir, { index: 'index.html' }));

app.get('/api/health', (_req, res) => res.json({ ok: true }));
app.use('/api/auth', authRoutes);

app.use('/api', authenticate);
// Foreground game polling also renews presence, so a temporary WebSocket
// failure cannot make an actively playing user look disconnected.
app.use('/api/shan', async (req, _res, next) => {
  try {
    const room = req.path.match(/^\/rooms\/(\d+)\/game$/);
    if (req.method === 'GET' && room && (await onlineShanEnabled(db) || await localShanRoomPresenceEnabled(db))) {
      const roomId = Number(room[1]);
      const member = Number.isSafeInteger(roomId) && (await db.execute({ sql: `SELECT 1 FROM shan_room_members m
        JOIN shan_rooms r ON r.id = m.room_id WHERE m.room_id = ? AND m.user_id = ? AND r.status = 'open' LIMIT 1`, args: [roomId, req.user.id] })).rows[0];
      if (member) await renewShanPresence(db, `room:${roomId}:${req.user.id}`, req.user.id, Date.now() + 15000);
    }
    next();
  } catch (error) { next(error); }
});
app.get('/api/meta', async (req, res) => {
  const [betTypes, prizeRates] = await Promise.all([
    all(db, 'SELECT * FROM bet_types WHERE is_active = 1 ORDER BY id'),
    all(db, `SELECT bet_type_id, multiplier FROM prize_rates WHERE prize_set_id = ? AND side = 'sale'`, [req.user.prize_set_id]),
  ]);
  res.json({ bet_types: betTypes, prize_rates: prizeRates });
});
app.use('/api/users', userRoutes);
app.use('/api/wallet', walletRoutes);
app.use('/api/game-wallet', gameWalletRoutes);
app.use('/api/game-point-vouchers', gamePointVoucherRoutes);
app.use('/api/wallet-requests', walletRequestRoutes);
app.use('/api/slip-cancel-requests', slipCancelRequestRoutes);
app.use('/api/sales-data', salesDataRoutes);
app.use('/api/terms', termRoutes);
app.use('/api/term-folders', termFolderRoutes);
app.use('/api/tickets', ticketRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/prize-sets', prizeRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/master-settings', masterSettingsRoutes);
app.use('/api/shan', shanPublicRoomRoutes);
app.use('/api/shan', shanPresenceRoutes);
app.use('/api/shan', shanSettingsRoutes);
app.use('/api/shan', shanGameViewRoutes);
app.use('/api/shan', shanGameRoutes);
app.use('/api/shan/local', shanLocalGameRoutes);
app.use('/api/shan', shanRoomRoutes);
// Big 2 (ဘစ်ဂျူး), the house's second game: its own tables, its own settlement, and nothing of
// ရှမ်းကိုးမီး (routes/big2.js).
app.use('/api', big2Routes);
// ဘူကြီး (Boo Gyi): five-card banker game replacing the Big 2 tile in the lobby.
app.use('/api', boogyiRoutes);
// ရာရှင် (Russian / 13-card poker), the house's third game: no turns at all — one deal, every seat
// arranges thirteen cards at once, then the table is locked and every hand turned face up
// (routes/russian.js).
app.use('/api', russianRoutes);
app.use('/api', myanmarRummyRoutes);
app.use('/api', privateRoomRentRoutes);
app.use('/api', adminGameRoomsRoutes);

// Client-side routes of the online web app (/login, /terms, /sale/3, ...) load its index.html.
app.get(/^\/(?!api\/|admin\/|agent\/|common\/).*/, (req, res, next) => {
  if (!existsSync(onlineWebIndex)) return next();
  res.sendFile(onlineWebIndex);
});

app.use((_req, _res, next) => next(notFound()));
app.use(errorHandler);
