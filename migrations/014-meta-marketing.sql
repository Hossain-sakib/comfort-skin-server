CREATE TABLE meta_marketing (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  pixel_id TEXT NOT NULL,
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1))
);
