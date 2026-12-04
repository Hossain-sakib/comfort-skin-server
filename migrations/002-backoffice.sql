CREATE TABLE suppliers (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  contact_name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
) STRICT;

CREATE TABLE purchase_orders (
  id INTEGER PRIMARY KEY,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  location_id INTEGER NOT NULL REFERENCES locations(id),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'partial', 'received', 'cancelled')),
  note TEXT NOT NULL DEFAULT '',
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
CREATE TABLE purchase_order_items (
  id INTEGER PRIMARY KEY,
  purchase_order_id INTEGER NOT NULL REFERENCES purchase_orders(id),
  variant_id INTEGER NOT NULL REFERENCES variants(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  received INTEGER NOT NULL DEFAULT 0 CHECK (received >= 0 AND received <= quantity),
  unit_cost INTEGER NOT NULL CHECK (unit_cost >= 0),
  UNIQUE (purchase_order_id, variant_id)
) STRICT;
CREATE TABLE purchase_receipts (
  id INTEGER PRIMARY KEY,
  purchase_order_id INTEGER NOT NULL REFERENCES purchase_orders(id),
  request_key TEXT NOT NULL,
  input_json TEXT NOT NULL,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (purchase_order_id, request_key)
) STRICT;

CREATE TABLE wholesale_price_lists (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  minimum_quantity INTEGER NOT NULL CHECK (minimum_quantity > 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
) STRICT;
CREATE TABLE wholesale_prices (
  price_list_id INTEGER NOT NULL REFERENCES wholesale_price_lists(id) ON DELETE CASCADE,
  variant_id INTEGER NOT NULL REFERENCES variants(id),
  minimum_quantity INTEGER NOT NULL CHECK (minimum_quantity > 0),
  unit_price INTEGER NOT NULL CHECK (unit_price > 0),
  PRIMARY KEY (price_list_id, variant_id, minimum_quantity)
) STRICT;
CREATE TABLE wholesale_applications (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL UNIQUE REFERENCES users(id),
  business_name TEXT NOT NULL,
  contact_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT NOT NULL,
  address TEXT NOT NULL,
  tax_id TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  price_list_id INTEGER REFERENCES wholesale_price_lists(id),
  decision_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  decided_at TEXT,
  CHECK (status <> 'approved' OR price_list_id IS NOT NULL)
) STRICT;
CREATE TABLE wholesale_requests (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'quoted', 'ordered')),
  input_json TEXT NOT NULL,
  quote_json TEXT,
  quote_note TEXT NOT NULL DEFAULT '',
  quote_expires_at TEXT,
  order_id INTEGER UNIQUE REFERENCES orders(id),
  request_key TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (user_id, request_key),
  CHECK (status <> 'ordered' OR order_id IS NOT NULL)
) STRICT;

CREATE TABLE banners (
  id INTEGER PRIMARY KEY,
  placement TEXT NOT NULL CHECK (placement IN ('hero', 'announcement', 'collection', 'wholesale')),
  collection_id INTEGER REFERENCES collections(id),
  headline TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  cta TEXT NOT NULL DEFAULT '',
  destination TEXT NOT NULL DEFAULT '',
  desktop_image TEXT NOT NULL DEFAULT '',
  mobile_image TEXT NOT NULL DEFAULT '',
  alt TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'unpublished')),
  starts_at TEXT,
  ends_at TEXT,
  priority INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
CREATE INDEX banners_public ON banners (placement, status, priority DESC);
CREATE TABLE discounts (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('fixed', 'percent')),
  value INTEGER NOT NULL CHECK (value > 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  starts_at TEXT,
  ends_at TEXT,
  redemption_limit INTEGER CHECK (redemption_limit > 0),
  redeemed INTEGER NOT NULL DEFAULT 0 CHECK (redeemed >= 0),
  CHECK (kind <> 'percent' OR value <= 100)
) STRICT;
CREATE TABLE discount_products (
  discount_id INTEGER NOT NULL REFERENCES discounts(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  PRIMARY KEY (discount_id, product_id)
) STRICT;
CREATE TABLE discount_collections (
  discount_id INTEGER NOT NULL REFERENCES discounts(id) ON DELETE CASCADE,
  collection_id INTEGER NOT NULL REFERENCES collections(id),
  PRIMARY KEY (discount_id, collection_id)
) STRICT;

CREATE TABLE campaign_media (
  id INTEGER PRIMARY KEY,
  filename TEXT NOT NULL UNIQUE,
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
  bytes INTEGER NOT NULL CHECK (bytes > 0),
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE TABLE stock_adjustments (
  request_key TEXT PRIMARY KEY,
  input_json TEXT NOT NULL,
  movement_id INTEGER NOT NULL REFERENCES stock_movements(id)
) STRICT;

CREATE TABLE wholesale_order_retries (
  user_id INTEGER NOT NULL REFERENCES users(id),
  request_key TEXT NOT NULL,
  input_json TEXT NOT NULL,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  PRIMARY KEY (user_id, request_key)
) STRICT;
