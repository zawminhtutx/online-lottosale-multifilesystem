import { Router } from 'express';
import { z } from 'zod';
import { db, one, withTransaction } from '../db.js';
import { requireRole } from '../auth.js';
import { forbidden } from '../errors.js';
import { privateRoomRentStatus, privateRoomRentTerms, renewPrivateRoomRent } from '../services/private-room-rent.js';

export const router = Router();
const gameSchema = z.enum(['russian', 'big2', 'boogyi', 'rummy']);
const id = z.coerce.number().int().positive().safe();
const tables = {
  russian: ['russian_rooms', 'russian_room_members'],
  big2: ['big2_rooms', 'big2_room_members'],
  boogyi: ['boogyi_rooms', 'boogyi_room_members'],
  rummy: ['myanmar_rummy_rooms', 'myanmar_rummy_members'],
};

router.get('/private-room-rent/:game/terms', requireRole('user', 'agent', 'master', 'admin'), async (req, res) =>
  res.json(await privateRoomRentTerms(db, gameSchema.parse(req.params.game))));
router.put('/private-room-rent/:game/terms', requireRole('admin'), async (req, res) => {
  const game = gameSchema.parse(req.params.game);
  const { hour_price: price } = z.object({ hour_price: z.number().int().min(0).max(1000000000) }).strict().parse(req.body);
  await db.execute({ sql: `INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=datetime('now')`,
    args: [`${game}_room_hour_price`, String(price)] });
  res.json(await privateRoomRentTerms(db, game));
});
router.get('/private-room-rent/:game/rooms/:roomId', requireRole('user', 'agent', 'master'), async (req, res) => {
  const game = gameSchema.parse(req.params.game), roomId = id.parse(req.params.roomId);
  const [rooms, members] = tables[game];
  if (!await one(db, `SELECT r.id FROM ${rooms} r JOIN ${members} m ON m.room_id=r.id
    WHERE r.id=? AND r.kind='private' AND r.status='open' AND m.user_id=?`, [roomId, req.user.id])) throw forbidden();
  res.json(await privateRoomRentStatus(db, game, roomId));
});
router.post('/private-room-rent/:game/rooms/:roomId/renew', requireRole('user', 'agent', 'master'), async (req, res) => {
  const game = gameSchema.parse(req.params.game), roomId = id.parse(req.params.roomId);
  const body = z.object({ hours: z.number().int().min(1).max(24), expected_price: z.number().int().nonnegative().safe(),
    expected_expiry: z.number().int().positive().safe() }).strict().parse(req.body);
  res.json(await withTransaction(tx => renewPrivateRoomRent(tx, { game, roomId, userId: req.user.id,
    hours: body.hours, expectedPrice: body.expected_price, expectedExpiry: body.expected_expiry })));
});
