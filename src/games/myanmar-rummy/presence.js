import { one } from '../../db.js';
import { badRequest, forbidden } from '../../errors.js';

export const RUMMY_DISCONNECT_GRACE_MS = 180000;

// Caller must authenticate and authorize the player. Never revive an already expired presence:
// the recovery worker will resolve it, even if a reconnect races the deadline.
export async function renewRummyPresence(tx, roundId, userId, now = Date.now()) {
  const row = await one(tx, `UPDATE myanmar_rummy_presence SET last_seen_ms=?
    WHERE round_id=? AND user_id=? AND last_seen_ms>? RETURNING user_id`,
  [now, roundId, userId, now - RUMMY_DISCONNECT_GRACE_MS]);
  if (!row) throw forbidden('ပြန်ဝင်ရန် သတ်မှတ်ချိန်ကျော်သွားပါပြီ');
}

// No player may finish the round after someone else's grace expired but before recovery runs.
export async function requireRummyPresenceCurrent(tx, roundId, now = Date.now()) {
  if (await one(tx, `SELECT user_id FROM myanmar_rummy_presence WHERE round_id=? AND last_seen_ms<=?
    AND user_id NOT IN (SELECT CAST(value AS INTEGER) FROM settings WHERE key GLOB 'rummy_bot_[0-9]*') LIMIT 1`,
    [roundId, now - RUMMY_DISCONNECT_GRACE_MS])) throw badRequest('ကစားသူပြန်ဝင်ချိန် ကျော်သွား၍ စာရင်းရှင်းနေပါသည်');
}
