import { all, db, one, withTransaction } from '../db.js';
import { badRequest, forbidden, notFound } from '../errors.js';
import { applyGamePoints } from './game-points.js';

// Table names are fixed here, never supplied as SQL by a client.
const games = Object.freeze({
  russian: { rooms: 'russian_rooms', members: 'russian_room_members' },
  big2: { rooms: 'big2_rooms', members: 'big2_room_members' },
  boogyi: { rooms: 'boogyi_rooms', members: 'boogyi_room_members' },
  rummy: { rooms: 'myanmar_rummy_rooms', members: 'myanmar_rummy_members' },
});
const config = (game) => {
  if (!Object.hasOwn(games, game)) throw badRequest('Invalid game');
  return games[game];
};
const expiryKey = (game, roomId) => `private_room_expiry:${game}:${roomId}`;

export async function privateRoomRentTerms(tx, game) {
  config(game);
  const row = await one(tx, 'SELECT value FROM settings WHERE key=?', [`${game}_room_hour_price`]);
  const price = row ? Number(row.value) : 0;
  if (!Number.isSafeInteger(price) || price < 0 || price > 1000000000) throw badRequest('Invalid room price');
  return { hour_price: price, max_hours: 24 };
}

export async function privateRoomRentStatus(tx, game, roomId) {
  config(game);
  const row = await one(tx, 'SELECT value FROM settings WHERE key=?', [expiryKey(game, roomId)]);
  const expiresAt = row ? Number(row.value) : null;
  if (expiresAt !== null && (!Number.isSafeInteger(expiresAt) || expiresAt <= 0)) throw badRequest('Invalid room expiry');
  return { expires_at_ms: expiresAt, server_now_ms: Date.now(), ...(await privateRoomRentTerms(tx, game)) };
}

export async function requirePrivateRoomTime(tx, game, roomId, now = Date.now()) {
  const { expires_at_ms: expiry } = await privateRoomRentStatus(tx, game, roomId);
  if (expiry !== null && expiry <= now) throw badRequest('အခန်းသက်တမ်း ကုန်သွားပါပြီ');
}

export async function closeExpiredPrivateRooms(now = Date.now(), { client = db, transact = withTransaction } = {}) {
  for (const [game, { rooms, members }] of Object.entries(games)) {
    if (!await one(client, "SELECT name FROM sqlite_master WHERE type='table' AND name=?", [rooms])) continue;
    const records = await all(client, `SELECT r.id FROM ${rooms} r JOIN settings s ON s.key=? || r.id
      WHERE r.kind='private' AND r.status='open' AND CAST(s.value AS INTEGER)<=?`, [`private_room_expiry:${game}:`, now]);
    for (const { id } of records) await transact(async tx => {
      const current = await one(tx, `SELECT r.id FROM ${rooms} r JOIN settings s ON s.key=? || r.id
        WHERE r.id=? AND r.kind='private' AND r.status='open' AND CAST(s.value AS INTEGER)<=?`, [`private_room_expiry:${game}:`, id, now]);
      if (!current) return;
      if (game === 'russian') await tx.execute({ sql: `UPDATE russian_games SET status='settled',settled_at=datetime('now')
        WHERE room_id=? AND status='showdown' AND showdown_until_ms<=?`, args: [id, now] });
      if (game === 'boogyi') await tx.execute({ sql: `UPDATE boogyi_games SET status='settled',settled_at=datetime('now')
        WHERE room_id=? AND status='showdown' AND showdown_until_ms<=?`, args: [id, now] });
      const active = game === 'big2' ? "SELECT id FROM big2_games WHERE room_id=? AND status='playing'"
        : game === 'russian' ? "SELECT id FROM russian_games WHERE room_id=? AND status IN ('arranging','showdown')"
          : game === 'boogyi' ? "SELECT id FROM boogyi_games WHERE room_id=? AND status IN ('banker_ask','betting','arranging','showdown')"
            : "SELECT id FROM myanmar_rummy_rounds WHERE room_id=? AND phase IN ('turn_draw','turn_discard','scoring_pending','needs_resolution')";
      if (await one(tx, active, [id])) return;
      await tx.execute({ sql: `DELETE FROM ${members} WHERE room_id=?`, args: [id] });
      await tx.execute({ sql: `UPDATE ${rooms} SET status='closed' WHERE id=? AND status='open'`, args: [id] });
    });
  }
}

export function startPrivateRoomClock() {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try { await closeExpiredPrivateRooms(); } catch (error) { console.error('Private room clock failed:', error); }
    finally { running = false; }
  }, 5000);
  timer.unref();
  return () => clearInterval(timer);
}

// Must run in the room creation transaction, after seating the creator. expectedPrice protects a
// player against a change between displaying the confirmation and charging their wallet.
export async function startPrivateRoomRent(tx, { game, roomId, userId, hours, expectedPrice, now = Date.now() }) {
  const { rooms, members } = config(game);
  const room = await one(tx, `SELECT r.id FROM ${rooms} r JOIN ${members} m ON m.room_id=r.id
    WHERE r.id=? AND r.owner_id=? AND r.kind='private' AND r.status='open' AND m.user_id=?`, [roomId, userId, userId]);
  if (!room) throw notFound('Room not found');
  if (await one(tx, 'SELECT key FROM settings WHERE key=?', [expiryKey(game, roomId)])) throw badRequest('Room timer already exists');
  const { hour_price: price, max_hours: maxHours } = await privateRoomRentTerms(tx, game);
  if (price !== expectedPrice) throw badRequest('အခန်းခ ပြောင်းလဲသွားသည် — ပြန်စစ်ပါ');
  if (!Number.isSafeInteger(hours) || hours < 1 || hours > maxHours) throw badRequest('အခန်းအချိန် မမှန်ပါ');
  const points = price * hours;
  if (!Number.isSafeInteger(points)) throw badRequest('အခန်းခ များလွန်းပါသည်');
  if (points) await applyGamePoints(tx, userId, -points, 'room', { note: `${game} room ${roomId}: ${hours} hour(s)` });
  const expiresAt = now + hours * 3600000;
  await tx.execute({ sql: 'INSERT INTO settings(key,value) VALUES (?,?)', args: [expiryKey(game, roomId), String(expiresAt)] });
  return { expires_at_ms: expiresAt, points };
}

// expectedExpiry serializes concurrent renewal decisions; stale clients never pay a second time.
export async function renewPrivateRoomRent(tx, { game, roomId, userId, hours, expectedPrice, expectedExpiry, now = Date.now() }) {
  const { rooms, members } = config(game);
  const room = await one(tx, `SELECT r.id FROM ${rooms} r JOIN ${members} m ON m.room_id=r.id
    WHERE r.id=? AND r.kind='private' AND r.status='open' AND m.user_id=?`, [roomId, userId]);
  if (!room) throw forbidden('အခန်းထဲရှိ player သာ ဆက်ယူနိုင်သည်');
  const { hour_price: price, max_hours: maxHours, expires_at_ms: expiry } = await privateRoomRentStatus(tx, game, roomId);
  if (!expiry || expiry <= now) throw badRequest('အခန်းသက်တမ်း ကုန်သွားပါပြီ');
  if (expiry !== expectedExpiry) throw badRequest('အခန်းကို ဆက်ယူပြီးဖြစ်သည် — ပြန်စစ်ပါ');
  if (price !== expectedPrice) throw badRequest('အခန်းခ ပြောင်းလဲသွားသည် — ပြန်စစ်ပါ');
  if (!Number.isSafeInteger(hours) || hours < 1 || hours > maxHours) throw badRequest('အခန်းအချိန် မမှန်ပါ');
  const points = price * hours;
  if (!Number.isSafeInteger(points)) throw badRequest('အခန်းခ များလွန်းပါသည်');
  const next = expiry + hours * 3600000;
  const changed = await one(tx, 'UPDATE settings SET value=?,updated_at=datetime(\'now\') WHERE key=? AND value=? RETURNING key',
    [String(next), expiryKey(game, roomId), String(expiry)]);
  if (!changed) throw badRequest('အခန်းကို ဆက်ယူပြီးဖြစ်သည်');
  if (points) await applyGamePoints(tx, userId, -points, 'room', { note: `${game} room ${roomId}: renewal ${hours} hour(s)` });
  return { expires_at_ms: next, points };
}
