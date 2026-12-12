import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@libsql/client';

const { saveMasterTelegram, masterTelegramCredentials, masterTelegramStatus } = await import('../src/services/master-telegram.js');
const { telegramClosedLedgers } = await import('../src/services/ledger-telegram.js');

test('each master ledger uses only that master bot and group for 2D and 3D', async () => {
  const db = createClient({ url: 'file::memory:' });
  try {
    await db.executeMultiple(`CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT,updated_at TEXT);
      CREATE TABLE users(id INTEGER PRIMARY KEY,role TEXT,status TEXT);
      CREATE TABLE term_folders(id INTEGER PRIMARY KEY,master_id INTEGER,name TEXT);
      CREATE TABLE terms(id INTEGER PRIMARY KEY,folder_id INTEGER,description TEXT,game TEXT,close_at TEXT,status TEXT,ledger_telegram_at TEXT);
      CREATE TABLE v_number_totals(term_id INTEGER,bet_type_id INTEGER,number TEXT,units INTEGER);
      CREATE TABLE term_unit_limits(term_id INTEGER,bet_type_id INTEGER,max_units INTEGER);
      INSERT INTO users VALUES (1,'master','active'),(2,'master','active'),(3,'master','active');
      INSERT INTO term_folders VALUES (1,1,'A'),(2,2,'B'),(3,3,'C');
      INSERT INTO terms VALUES (1,1,'A 2D','2D','2020-01-01T00:00:00Z','closed',NULL),
        (2,2,'B 3D','3D','2020-01-01T00:00:00Z','closed',NULL),
        (3,3,'No bot','2D','2020-01-01T00:00:00Z','closed',NULL),
        (6,1,'Due and open','2D','2020-01-01T00:00:00Z','open',NULL),
        (7,1,'Future open','2D','2099-01-01T00:00:00Z','open',NULL);
      INSERT INTO settings(key,value) VALUES ('master_settings_1','{"telegram_auto_send":true}'),
        ('master_settings_2','{"telegram_auto_send":true}'),('master_settings_3','{"telegram_auto_send":true}');`);
    const tokenA = '123456:AAAAAAAAAAAAAAAAAAAAAAAAAA', tokenB = '789012:BBBBBBBBBBBBBBBBBBBBBBBBBB';
    await saveMasterTelegram(db, 1, { token: tokenA, groupId: '-100111', now: 1 });
    await saveMasterTelegram(db, 2, { token: tokenB, groupId: '-100222', now: 1 });
    const status = await masterTelegramStatus(db, 1);
    assert.deepEqual(status, { configured: true, group_id: '-100111' });
    assert.ok(!JSON.stringify((await db.execute('SELECT value FROM settings')).rows).includes(tokenA));
    await assert.rejects(saveMasterTelegram(db, 1, { groupId: '12345' }), /Chat ID/);
    await saveMasterTelegram(db, 1, { groupId: '-100333' });
    assert.equal((await masterTelegramCredentials(db, 1)).token, tokenA);
    const sent = [];
    assert.equal(await telegramClosedLedgers(db, { send: async (token, groupId, text) => {
      if (text.includes('Due and open')) assert.equal((await db.execute('SELECT status FROM terms WHERE id=6')).rows[0].status, 'closed');
      sent.push({ token, groupId, text });
    } }), 3);
    assert.equal((await db.execute('SELECT status FROM terms WHERE id=7')).rows[0].status, 'open');
    assert.ok(sent.some(row => row.token === tokenA && row.groupId === '-100333' && row.text.includes('A 2D')));
    assert.ok(sent.some(row => row.token === tokenB && row.groupId === '-100222' && row.text.includes('B 3D')));
    assert.ok(sent.every(row => (row.token === tokenA && row.groupId === '-100333') || (row.token === tokenB && row.groupId === '-100222')));
    assert.equal((await db.execute('SELECT ledger_telegram_at FROM terms WHERE id=3')).rows[0].ledger_telegram_at, null);
    assert.equal(await telegramClosedLedgers(db, { send: async () => assert.fail('duplicate') }), 0);
    await db.execute("INSERT INTO terms VALUES (4,1,'Retry','2D','2020-01-01T00:00:00Z','closed',NULL)");
    assert.equal(await telegramClosedLedgers(db, { send: async () => { throw new Error('offline'); } }), 0);
    assert.equal((await db.execute('SELECT ledger_telegram_at FROM terms WHERE id=4')).rows[0].ledger_telegram_at, null);
    assert.equal(await telegramClosedLedgers(db, { send: async () => {} }), 1);
    await db.executeMultiple("INSERT INTO users VALUES (4,'master','active'); INSERT INTO term_folders VALUES (4,4,'D'); INSERT INTO terms VALUES (5,4,'Old','2D','2020-01-01T00:00:00Z','closed',NULL); INSERT INTO settings(key,value) VALUES ('master_settings_4','{\"telegram_auto_send\":true}')");
    await saveMasterTelegram(db, 4, { token: tokenA, groupId: '-100444' });
    assert.equal(await telegramClosedLedgers(db, { send: async () => assert.fail('old ledger must not be sent') }), 0);
  } finally { db.close(); }
});
