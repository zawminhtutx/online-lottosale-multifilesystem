// Per-master configuration saved in the settings table (key = master_settings_{userId}).
// These settings affect downline behaviour: agent commission UI, prize set assignment,
// wallet display for users, and whether users may rename their own shop.
import { Router } from 'express';
import { z } from 'zod';
import { db, one } from '../db.js';
import { requireRole } from '../auth.js';
import { masterTelegramStatus, saveMasterTelegram } from '../services/master-telegram.js';

export const router = Router();

const schema = z.object({
  allow_agent_commission: z.boolean().optional(),
  allow_prize_assign: z.boolean().optional(),
  user_wallet_display: z.enum(['upline', 'master']).optional(),
  allow_name_edit: z.boolean().optional(),
  smtp_host: z.string().trim().max(200).optional(),
  smtp_port: z.number().int().min(1).max(65535).optional(),
  smtp_user: z.string().trim().max(200).optional(),
  smtp_pass: z.string().max(200).optional(),
  smtp_from: z.string().trim().max(200).optional(),
  email_auto_send: z.boolean().optional(),
  telegram_auto_send: z.boolean().optional(),
  company_name: z.string().trim().max(200).optional(),
});

function key(userId) { return `master_settings_${userId}`; }

export async function getMasterSettings(userId, client = db) {
  const row = await one(client, 'SELECT value FROM settings WHERE key = ?', [key(userId)]);
  return row ? JSON.parse(row.value) : {};
}

router.get('/telegram', requireRole('master'), async (req, res) => res.json(await masterTelegramStatus(db, req.user.id)));
router.put('/telegram', requireRole('master'), async (req, res) => {
  const body = z.object({ bot_token: z.string().trim().max(150).optional(), group_id: z.string().trim().max(21) }).strict().parse(req.body);
  res.json(await saveMasterTelegram(db, req.user.id, { token: body.bot_token, groupId: body.group_id }));
});
router.delete('/telegram', requireRole('master'), async (req, res) => {
  await db.execute({ sql: 'DELETE FROM settings WHERE key=?', args: [`master_telegram_${req.user.id}`] });
  res.json({ configured: false, group_id: '' });
});

router.get('/', requireRole('master'), async (req, res) => {
  res.json(await getMasterSettings(req.user.id));
});

router.put('/', requireRole('master'), async (req, res) => {
  const data = schema.parse(req.body);
  const existing = await getMasterSettings(req.user.id);
  const merged = { ...existing, ...data };
  await db.execute({
    sql: `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
          ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    args: [key(req.user.id), JSON.stringify(merged)],
  });
  res.json(merged);
});
