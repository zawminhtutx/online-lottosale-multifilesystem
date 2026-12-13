import { all, db, one, withTransaction } from '../db.js';
import { advanceBoogyiGame } from './boogyi-game.js';
import { pruneOfflineBoogyiPublicMembers } from './boogyi-rooms.js';

export async function reconcileBoogyiGames(now = Date.now()) {
  if (!await one(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'boogyi_games'")) return;
  const games = await all(db, `SELECT id FROM boogyi_games WHERE
    status IN ('banker_ask', 'betting', 'arranging') AND phase_deadline_ms IS NOT NULL AND phase_deadline_ms <= ?`, [now]);
  for (const game of games) {
    try {
      await withTransaction((tx) => advanceBoogyiGame(tx, game.id, now));
    } catch (error) {
      console.error(`ဘူကြီး game ${game.id} recovery failed:`, error);
    }
  }
  try {
    await withTransaction((tx) => pruneOfflineBoogyiPublicMembers(tx, now));
  } catch (error) {
    console.error('ဘူကြီး public seat prune failed:', error);
  }
}

export function startBoogyiClock() {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try { await reconcileBoogyiGames(); }
    catch (error) { console.error('ဘူကြီး game clock failed:', error); }
    finally { running = false; }
  }, 2000);
  timer.unref();
  return () => clearInterval(timer);
}
