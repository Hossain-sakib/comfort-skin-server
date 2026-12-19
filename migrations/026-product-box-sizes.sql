ALTER TABLE products ADD COLUMN box_sizes TEXT NOT NULL DEFAULT '';
UPDATE products SET box_sizes = '3';
