import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@libsql/client';
import { calculateTelegramSummary, queueSettlementTelegram } from '../src/services/telegram-settlement.js';
import { saveMasterTelegram } from '../src/services/master-telegram.js';
import { telegramSettlementNotifications } from '../src/services/ledger-telegram.js';

test('settlement message uses gross sales, rounded commission and the owning master group', async () => {
  assert.deepEqual(calculateTelegramSummary(9520000, 200000, 1500), { gross: 9520000, commission: 1428000, payout: 200000, total: 7892000 });
  assert.equal(calculateTelegramSummary(103, 0, 1500).commission, 15);
  assert.equal(calculateTelegramSummary(110, 0, 1500).commission, 17);
  assert.deepEqual(calculateTelegramSummary(100000, 5000, 2500), { gross: 100000, commission: 25000, payout: 5000, total: 70000 });
  const db = createClient({ url: 'file::memory:' });
  try {
    await db.executeMultiple(`CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT,updated_at TEXT);
      CREATE TABLE users(id INTEGER PRIMARY KEY,role TEXT,status TEXT);
      CREATE TABLE term_folders(id INTEGER PRIMARY KEY,master_id INTEGER);
      CREATE TABLE terms(id INTEGER PRIMARY KEY,folder_id INTEGER,description TEXT,game TEXT);
      CREATE TABLE term_results(term_id INTEGER,slot INTEGER,label TEXT,value TEXT);
      CREATE TABLE tickets(term_id INTEGER,status TEXT,kind TEXT,gross_amount INTEGER,win_amount INTEGER);
      INSERT INTO users VALUES (1,'master','active'); INSERT INTO term_folders VALUES (1,1);
      INSERT INTO terms VALUES (1,1,'2D result','2D'); INSERT INTO term_results VALUES (1,2,'2D','17');
      INSERT INTO tickets VALUES (1,'won','sale',9520000,200000), (1,'cancelled','sale',500,0),
        -- A Buy slip is the house's own lay-off with a dealer: it is not part of these figures.
        (1,'won','purchase',-2000,-40000);`);
    await assert.rejects(queueSettlementTelegram(db, 1, { result: true, summary: true, discountHundredths: 1500 }), /bot/);
    await saveMasterTelegram(db, 1, { token: '123456:AAAAAAAAAAAAAAAAAAAAAAAAAA', groupId: '-100111' });
    await queueSettlementTelegram(db, 1, { result: true, summary: true, discountHundredths: 1500 });
    const sent = [];
    assert.equal(await telegramSettlementNotifications(db, { send: async (token, group, text) => sent.push({ token, group, text }) }), 1);
    assert.equal(sent[0].group, '-100111');
    assert.match(sent[0].text, /2D: 17/);
    assert.match(sent[0].text, /အရောင်း  9520000/);
    assert.match(sent[0].text, /ကော်  -1428000/);
    assert.match(sent[0].text, /လျော်  -200000/);
    assert.match(sent[0].text, /Total  7892000/);
    assert.equal(await telegramSettlementNotifications(db, { send: async () => assert.fail('duplicate') }), 0);
    await queueSettlementTelegram(db, 1, { result: true, summary: false, discountHundredths: 0 });
    assert.equal(await telegramSettlementNotifications(db, { send: async () => { throw new Error('offline'); } }), 0);
    let deliveries = 0;
    const send = async () => { deliveries++; await new Promise(resolve => setTimeout(resolve, 20)); };
    await Promise.all([telegramSettlementNotifications(db, { send }), telegramSettlementNotifications(db, { send })]);
    assert.equal(deliveries, 1);
  } finally { db.close(); }
});
