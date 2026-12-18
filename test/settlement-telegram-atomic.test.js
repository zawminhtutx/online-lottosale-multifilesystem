import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { applyLateUserColumns } from './helpers/late-user-columns.js';

const directory = mkdtempSync(join(tmpdir(), 'telegram-settlement-'));
process.env.TURSO_DATABASE_URL = pathToFileURL(join(directory, 'test.db')).href;
delete process.env.TURSO_AUTH_TOKEN;
process.env.JWT_SECRET = 'test-only-settlement-key';
const { db } = await import('../src/db.js');
const { settleTerm } = await import('../src/services/settlement.js');
const { saveMasterTelegram } = await import('../src/services/master-telegram.js');
const { telegramSettlementNotifications } = await import('../src/services/ledger-telegram.js');

test('Telegram selection and payout commit together and failed configuration rolls back settlement', async () => {
  try {
    for (const file of ['../db/schema.sql', '../db/seed.sql']) await db.executeMultiple(readFileSync(new URL(file, import.meta.url), 'utf8'));
    // settleTerm reads tickets.kind, which migration 055 adds on top of this schema snapshot.
    await applyLateUserColumns(db);
    await db.executeMultiple(`INSERT INTO users(id,username,password_hash,role,name) VALUES (10,'master-test','x','master','M'),(11,'user-test','x','user','U');
      INSERT INTO term_folders(id,name,master_id) VALUES (1,'book',10);
      INSERT INTO terms(id,description,game,unit_price,status,folder_id) VALUES (1,'Example','2D',25,'closed',1);
      INSERT INTO tickets(id,term_id,slip_no,user_id,gross_amount,net_amount,created_by) VALUES (1,1,'1',11,9520000,9520000,10);
      INSERT INTO ticket_items(ticket_id,term_id,bet_type_id,number,units,amount,multiplier) VALUES (1,1,0,'17',8000,200000,1);`);
    const options = { newResults: [{ slot: 2, label: '2D', value: '17' }], telegram: { result: true, summary: true, discountHundredths: 1500 } };
    await assert.rejects(settleTerm(1, 10, options), /Telegram bot/);
    assert.equal((await db.execute('SELECT status FROM terms WHERE id=1')).rows[0].status, 'closed');
    assert.equal((await db.execute('SELECT status FROM tickets WHERE id=1')).rows[0].status, 'active');
    assert.equal(Number((await db.execute('SELECT balance FROM users WHERE id=11')).rows[0].balance), 0);
    await saveMasterTelegram(db, 10, { token: '123456:AAAAAAAAAAAAAAAAAAAAAAAAAA', groupId: '-100111' });
    const result = await settleTerm(1, 10, options);
    assert.equal(Number(result.payout), 200000);
    assert.equal(Number((await db.execute('SELECT balance FROM users WHERE id=11')).rows[0].balance), 200000);
    const sent = [];
    assert.equal(await telegramSettlementNotifications(db, { send: async (_, group, text) => sent.push({ group, text }) }), 1);
    assert.equal(sent[0].group, '-100111');
    assert.match(sent[0].text, /Total  7892000/);
  } finally {
    db.close();
    try { rmSync(directory, { recursive: true, force: true }); } catch { /* Windows may hold temporary DB */ }
  }
});
