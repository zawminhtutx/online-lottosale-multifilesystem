import { z } from 'zod';
import { one } from '../../db.js';
import { validateLoneCardSelection } from './lone-cards.js';
import { policySchema } from './rooms.js';

// The game remains disabled by default. The admin may change these creator ceilings at any time;
// each room still chooses its own game fee and lone rate within them.
// house_fee_percent: admin-only cut of a seat's positive settlement (default 5%).
export const defaultRummySettings = Object.freeze({
  enabled: false,
  house_fee_percent: 5,
  policy: {
    maxGameFee: 10000000, maxLoneRate: 10000000,
    loneCards: { allowedFaces: [{ rank: '7', suit: 'diamonds' }, { rank: 'A', suit: 'spades' }], allowJokers: true },
  },
});
const schema = z.object({
  enabled: z.boolean(),
  house_fee_percent: z.number().int().min(0).max(100).default(5),
  policy: policySchema,
}).strict();

export async function readRummySettings(tx) {
  const row = await one(tx, "SELECT value FROM settings WHERE key = 'myanmar_rummy_settings'");
  if (!row) return structuredClone(defaultRummySettings);
  const parsed = schema.parse(JSON.parse(row.value));
  validateLoneCardSelection({ faces: parsed.policy.loneCards.allowedFaces, includeJokers: parsed.policy.loneCards.allowJokers }, parsed.policy.loneCards);
  return parsed;
}

export async function saveRummySettings(tx, value) {
  const parsed = schema.parse(value);
  validateLoneCardSelection({ faces: parsed.policy.loneCards.allowedFaces, includeJokers: parsed.policy.loneCards.allowJokers }, parsed.policy.loneCards);
  await tx.execute({ sql: `INSERT INTO settings(key,value) VALUES ('myanmar_rummy_settings',?)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')`, args: [JSON.stringify(parsed)] });
  return parsed;
}
