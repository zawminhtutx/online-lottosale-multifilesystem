import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ledgerTimestamp } from '../src/services/ledger-format.js';

test('Telegram ledger time uses Myanmar time across day and year boundaries', () => {
  const options = { timeZone: 'Asia/Yangon' };
  assert.equal(ledgerTimestamp(new Date('2026-12-31T17:29:59Z'), options), '12/31/2026 11:59:59 PM');
  assert.equal(ledgerTimestamp(new Date('2026-12-31T17:30:00Z'), options), '01/01/2027 12:00:00 AM');
  assert.equal(ledgerTimestamp(new Date('2026-01-01T05:30:00Z'), options), '01/01/2026 12:00:00 PM');
});
