CREATE TABLE catalog_variant_product_history (
  variant_id INTEGER NOT NULL REFERENCES variants(id),
  product_id INTEGER NOT NULL REFERENCES products(id),
  PRIMARY KEY (variant_id, product_id)
) STRICT;
