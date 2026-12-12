ALTER TABLE users ADD COLUMN dealer INTEGER NOT NULL DEFAULT 0 CHECK (dealer IN (0, 1));
ALTER TABLE term_purchases ADD COLUMN dealer_id INTEGER REFERENCES users(id);
UPDATE settings SET value = '47' WHERE key = 'schema_version';
