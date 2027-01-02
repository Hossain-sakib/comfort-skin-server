ALTER TABLE shipping_methods ADD COLUMN coverage TEXT NOT NULL DEFAULT 'all'
  CHECK (coverage IN ('all', 'dhaka', 'outside_dhaka'));
