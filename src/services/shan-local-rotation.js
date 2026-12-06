import { one } from '../db.js';
import { nextBanker } from './shan-rotation.js';
import { startLocalBotBanker } from './shan-banker.js';
import { openNextHand } from './shan-hands.js';

// Invoke only from the gated local-test API, inside its write transaction.
// seatPassed: the player whose turn it was to bank let their time run out, so the house takes the
// chair for this game rather than leaving the table with no hand (shan-local-clock.js).
export async function startNextLocalBot(tx, roomId, { seatPassed = false } = {}) {
  if (await one(tx, `SELECT id FROM shan_banker_turns WHERE room_id = ? AND status = 'active'`, [roomId])) return null;
  const next = await nextBanker(tx, roomId);
  if (!next?.is_bot && !seatPassed) return null;
  const room = await one(tx, `SELECT owner_id FROM shan_rooms WHERE id = ? AND status = 'open'
    AND (expires_at IS NULL OR expires_at > datetime('now'))`, [roomId]);
  if (!room) return null;
  const ledger = await one(tx, "SELECT key FROM settings WHERE key = 'shan_house_ledger_enabled' AND value = '1'");
  if (ledger) {
    const setting = await one(tx, "SELECT value FROM settings WHERE key = 'shan_bot_settings'");
    const bankroll = setting ? JSON.parse(setting.value).bankroll : 50;
    const wallet = await one(tx, 'SELECT balance FROM shan_house_wallet WHERE id = 1');
    // Insufficient funding must not roll back settlement of the previous hand.
    if (!wallet || wallet.balance < bankroll) return null;
  }
  const turn = await startLocalBotBanker(tx, { roomId, userId: room.owner_id, seatPassed });
  const hand = await openNextHand(tx, turn.id);
  return { turnId: turn.id, handId: hand.id };
}
