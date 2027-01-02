ALTER TABLE variants ADD COLUMN removed INTEGER NOT NULL DEFAULT 0
  CHECK (removed IN (0, 1) AND (removed = 0 OR active = 0));
