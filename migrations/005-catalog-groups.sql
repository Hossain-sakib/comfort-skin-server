CREATE TABLE catalog_group_members (
  source_product_id INTEGER PRIMARY KEY REFERENCES products(id),
  target_product_id INTEGER NOT NULL REFERENCES products(id),
  appearance TEXT NOT NULL,
  CHECK (source_product_id <> target_product_id)
) STRICT;

CREATE TABLE variant_catalog_sources (
  variant_id INTEGER PRIMARY KEY REFERENCES variants(id),
  source_product_id INTEGER NOT NULL REFERENCES products(id)
) STRICT;
