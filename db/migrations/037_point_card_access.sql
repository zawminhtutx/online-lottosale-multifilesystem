-- Masters may print and sell game point cards when the admin allows it, one account at a time.
-- Off by default: a master sells nothing until the admin turns it on.
BEGIN IMMEDIATE;
ALTER TABLE users ADD COLUMN point_card_access INTEGER NOT NULL DEFAULT 0 CHECK (point_card_access IN (0, 1));
UPDATE settings SET value = 37 WHERE key = 'schema_version';
COMMIT;
