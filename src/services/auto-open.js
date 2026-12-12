import { all, db } from '../db.js';
import { broadcast } from '../live.js';

// Auto Active: a draft term ("Active မလုပ်ရသေး") opens by itself once its open time (open_at) has
// come, without the admin pressing ▶ Active. Unactive clears open_at (see PATCH /terms/:id), so a
// term the admin hid on purpose stays hidden.
export async function openDueTerms(client = db) {
  const drafts = await all(client, `SELECT id, open_at FROM terms WHERE status = 'draft' AND open_at IS NOT NULL`);
  const now = Date.now();
  const due = drafts.filter((t) => Date.parse(t.open_at) <= now).map((t) => t.id);
  if (!due.length) return 0;
  await client.execute({
    sql: `UPDATE terms SET status = 'open' WHERE status = 'draft' AND id IN (${due.map(() => '?').join(',')})`,
    args: due,
  });
  broadcast('terms');
  return due.length;
}

// A close-time ledger is only eligible after the term has actually transitioned to closed.
export async function closeDueTerms(client = db, now = Date.now()) {
  const rows = await all(client, "SELECT id,close_at FROM terms WHERE status='open' AND close_at IS NOT NULL");
  const due = rows.filter(row => Number.isFinite(Date.parse(row.close_at)) && Date.parse(row.close_at) <= now);
  if (!due.length) return 0;
  let closed = 0;
  for (const row of due) {
    const result = await client.execute({ sql: "UPDATE terms SET status='closed' WHERE status='open' AND id=? AND close_at=?", args: [row.id, row.close_at] });
    closed += result.rowsAffected;
  }
  if (closed) broadcast('terms');
  return closed;
}

// Checks every [ms] (30 s by default); also run on start. Doesn't keep the process alive.
export function startAutoOpen(ms = 30_000) {
  const run = async () => { try { await openDueTerms(); await closeDueTerms(); } catch (e) { console.error('term scheduler:', e.message); } };
  run();
  setInterval(run, ms).unref();
}
