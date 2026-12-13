import { Router } from 'express';
import { z } from 'zod';
import { all, db, one, withTransaction } from '../db.js';
import { requireRole } from '../auth.js';
import { badRequest, notFound } from '../errors.js';

export const router = Router();
const schema = z.enum(['shan', 'big2', 'boogyi', 'russian', 'rummy']);
const tables = { shan: 'shan_rooms', big2: 'big2_rooms', boogyi: 'boogyi_rooms', russian: 'russian_rooms', rummy: 'myanmar_rummy_rooms' };
const id = z.coerce.number().int().positive().safe();
const deletedKey = (game, roomId) => `admin_room_deleted:${game}:${roomId}`;

router.get('/admin-game-rooms/:game/closed', requireRole('admin'), async (req, res) => {
  const game = schema.parse(req.params.game), table = tables[game];
  const roomName = game === 'rummy' || game === 'russian' ? 'r.name' :
    `(SELECT value FROM settings WHERE key='${game}_room_name:' || r.id)`;
  // boogyi / big2 / shan store names in settings; rummy & russian have r.name column.
  res.json(await all(db, `SELECT r.id,r.owner_id,r.kind,r.status,r.created_at,${roomName} AS name
    FROM ${table} r WHERE r.status='closed' AND NOT EXISTS (SELECT 1 FROM settings s WHERE s.key=? || r.id)
    ORDER BY r.id DESC`, [`admin_room_deleted:${game}:`]));
});

router.delete('/admin-game-rooms/:game/:roomId', requireRole('admin'), async (req, res) => {
  const game = schema.parse(req.params.game), roomId = id.parse(req.params.roomId), table = tables[game];
  await withTransaction(async tx => {
    const room = await one(tx, `SELECT status FROM ${table} WHERE id=?`, [roomId]);
    if (!room) throw notFound('Room not found');
    if (room.status !== 'closed') throw badRequest('အခန်းကို အရင်ပိတ်ပါ');
    await tx.execute({ sql: 'INSERT OR IGNORE INTO settings(key,value) VALUES (?,?)', args: [deletedKey(game, roomId), '1'] });
  });
  res.json({ deleted: true });
});
