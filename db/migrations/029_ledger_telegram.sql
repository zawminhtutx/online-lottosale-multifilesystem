ALTER TABLE terms ADD COLUMN ledger_telegram_at TEXT;

UPDATE settings SET value = 29 WHERE key = 'schema_version';
