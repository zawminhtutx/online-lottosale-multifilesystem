import { all, db, one, withTransaction } from '../db.js';
import { advanceRussianGame } from './russian-game.js';
import { pruneOfflineRussianPublicMembers } from './russian-rooms.js';
import { pruneOfflineBig2PublicMembers } from './big2-rooms.js';

// Finish expired games even when every player has disconnected. The schema check lets the
// server start safely before the Russian migrations have been applied.
export async function reconcileRussianGames(now = Date.now()) {
  if (!await one(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'russian_games'")) return;
  const games = await all(db, `SELECT id FROM russian_games WHERE
    status = 'arranging' AND arrange_deadline_ms <= ?`, [now]);
  for (const game of games) {
    try {
      await withTransaction((tx) => advanceRussianGame(tx, game.id, now));
    } catch (error) {
      console.error(`Russian game ${game.id} recovery failed:`, error);
    }
  }
  try { await withTransaction((tx) => pruneOfflineRussianPublicMembers(tx, now)); }
  catch (error) { console.error('Russian public seat prune failed:', error); }
  try { await withTransaction((tx) => pruneOfflineBig2PublicMembers(tx, now)); }
  catch (error) { console.error('Big2 public seat prune failed:', error); }
}

export function startRussianClock() {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try { await reconcileRussianGames(); }
    catch (error) { console.error('Russian game clock failed:', error); }
    finally { running = false; }
  }, 5000);
  timer.unref();
  return () => clearInterval(timer);
}
