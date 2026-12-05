import { Router } from 'express';
import { all, db } from '../db.js';
import { onlineUserIds } from '../live.js';
import { onlineShanEnabled } from '../services/shan-online-public.js';
import { sharedShanOnlineIds } from '../services/shan-online-presence.js';

export const router = Router();

// Only public account identifiers are returned; contact and wallet data are private.
router.get('/online', async (req, res) => {
  const online = await onlineShanEnabled(db) ? await sharedShanOnlineIds(db) : onlineUserIds();
  const ids = online.filter((id) => id !== req.user.id);
  if (!ids.length) return res.json([]);
  const placeholders = ids.map(() => '?').join(',');
  const users = await all(db,
    `SELECT id, username, name, name_mm FROM users WHERE status = 'active' AND role IN ('user', 'agent', 'master') AND id IN (${placeholders}) ORDER BY username`,
    ids);
  res.json(users);
});
