-- foreign-key-rebuild
CREATE TABLE variants_with_sequence (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id),
  sku TEXT NOT NULL UNIQUE,
  color TEXT NOT NULL,
  size TEXT NOT NULL,
  pack_size INTEGER NOT NULL DEFAULT 1 CHECK (pack_size > 0),
  price INTEGER NOT NULL CHECK (price >= 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  brand TEXT NOT NULL DEFAULT '',
  removed INTEGER NOT NULL DEFAULT 0 CHECK (removed IN (0, 1) AND (removed = 0 OR active = 0)),
  UNIQUE(product_id, color, size, pack_size)
);

INSERT INTO variants_with_sequence (id, product_id, sku, color, size, pack_size, price, active, brand, removed)
SELECT id, product_id, sku, color, size, pack_size, price, active, brand, removed FROM variants;

DROP TABLE variants;
ALTER TABLE variants_with_sequence RENAME TO variants;
CREATE INDEX variants_product ON variants(product_id);
