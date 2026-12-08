import { all } from '../db.js';

// Shared ledger formatter for Telegram and email close-time sends.
// Output matches the two-column layout:
//   MM/DD/YYYY HH:MM:SS AM/PM
//   description
//   ------------------------
//   00-    1000|01-    1000
//   ...
//   ------------------------
//    BREAK-1000
//    Total-96800(97%)

const SEP = '------------------------';

export function ledgerTimestamp(date = new Date(), { timeZone } = {}) {
  const p = n => String(n).padStart(2, '0');
  const parts = timeZone ? Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(date).map(({ type, value }) => [type, value])) : null;
  const h = parts ? Number(parts.hour) : date.getHours();
  const ap = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 || 12;
  const month = parts?.month ?? p(date.getMonth() + 1);
  const day = parts?.day ?? p(date.getDate());
  const year = parts?.year ?? date.getFullYear();
  const minute = parts?.minute ?? p(date.getMinutes());
  const second = parts?.second ?? p(date.getSeconds());
  return `${month}/${day}/${year} ${p(h12)}:${minute}:${second} ${ap}`;
}

export async function numberData(client, termId, betTypeId, digits) {
  const rows = await all(
    client,
    `SELECT number, units FROM v_number_totals WHERE term_id = ? AND bet_type_id = ?`,
    [termId, betTypeId]
  );
  const unitMap = new Map(rows.map((r) => [String(r.number).padStart(digits, '0'), Number(r.units) || 0]));
  const limitRows = await all(
    client,
    `SELECT max_units FROM term_unit_limits WHERE term_id = ? AND bet_type_id = ? LIMIT 1`,
    [termId, betTypeId]
  );
  const breakLimit = Number(limitRows[0]?.max_units ?? 0);
  const max = 10 ** digits;
  const nums = [];
  for (let i = 0; i < max; i++) {
    const num = String(i).padStart(digits, '0');
    nums.push({ num, u: unitMap.get(num) ?? 0 });
  }
  return { nums, breakLimit };
}

// Builds the plain-text ledger grid for one bet type (2D or 3D).
// description: term description string (no HTML).
// timestamp: formatted by ledgerTimestamp().
// companyName: optional company name shown as the first header line.
export function buildLedgerText(nums, { description, breakLimit, timestamp, companyName }) {
  const lines = companyName ? [companyName, timestamp, description, SEP] : [timestamp, description, SEP];
  for (let i = 0; i < nums.length; i += 2) {
    const left  = `${nums[i].num}-${String(nums[i].u).padStart(8)}`;
    const right = nums[i + 1] ? `|${nums[i + 1].num}-${String(nums[i + 1].u).padStart(8)}` : '';
    lines.push(left + right);
  }
  const total = nums.reduce((s, n) => s + n.u, 0);
  lines.push(SEP);
  if (breakLimit > 0) {
    const pct = Math.round((total / (nums.length * breakLimit)) * 100);
    lines.push(` BREAK-${breakLimit}`);
    lines.push(` Total-${total}(${pct}%)`);
  } else {
    lines.push(` Total-${total}`);
  }
  return lines.join('\n');
}
