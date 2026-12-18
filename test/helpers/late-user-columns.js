import { readFileSync } from 'node:fs';

// db/schema.sql is the snapshot of the database at migration 028, so a suite that builds from it
// lacks the account columns later migrations added — and the account queries (every authenticated
// request reads them) select those columns. This applies those late columns and puts the recorded
// schema version back, so each suite keeps the version its own migrations left behind.
const LATE = ['037_point_card_access.sql', '047_dealer.sql', '055_purchase_slips.sql', '056_purchase_slip_note.sql'];

export async function applyLateUserColumns(client) {
  const before = (await client.execute("SELECT value FROM settings WHERE key = 'schema_version'")).rows[0]?.value;
  for (const file of LATE) {
    await client.executeMultiple(readFileSync(new URL(`../../db/migrations/${file}`, import.meta.url), 'utf8'));
  }
  if (before !== undefined) {
    await client.execute({ sql: "UPDATE settings SET value = ? WHERE key = 'schema_version'", args: [before] });
  }
}
