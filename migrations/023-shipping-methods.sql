CREATE TABLE shipping_methods (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  fee INTEGER CHECK (fee IS NULL OR fee >= 0),
  active INTEGER NOT NULL CHECK (active IN (0, 1))
);

INSERT INTO shipping_methods (id, name, fee, active) VALUES (1, 'Standard delivery', NULL, 1);
ALTER TABLE orders ADD COLUMN shipping_method TEXT;
