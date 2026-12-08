CREATE TABLE product_swatches (
  product_id INTEGER NOT NULL REFERENCES products(id),
  color TEXT NOT NULL,
  swatch_body TEXT,
  swatch_band TEXT,
  PRIMARY KEY (product_id, color)
) STRICT;
