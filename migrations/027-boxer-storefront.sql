ALTER TABLE variants ADD COLUMN brand TEXT NOT NULL DEFAULT '';

-- Keep existing box SKUs and their stock, reservations and order-line references.
CREATE TEMP TABLE boxer_sources AS
SELECT p.id, p.category_id, p.images, p.fabric, p.care, p.size_guide,
  CASE p.slug WHEN 'jockey-trunks' THEN 'Jockey'
    WHEN 'calvin-klein-trunks' THEN 'Calvin Klein'
    WHEN 'tommy-hilfiger-trunks' THEN 'Tommy Hilfiger' END AS brand
FROM products p
WHERE p.slug IN ('jockey-trunks', 'calvin-klein-trunks', 'tommy-hilfiger-trunks')
  AND p.active = 1 AND p.demo = 0
  AND EXISTS (SELECT 1 FROM variants v WHERE v.product_id = p.id AND v.pack_size = 3 AND v.active = 1);

INSERT INTO products (category_id, slug, name, description, product_type, images, featured, fabric, care, size_guide)
SELECT category_id, 'boxer', 'Boxer', 'এক বক্সে তিনটি বক্সার। পছন্দের ব্র্যান্ড, রং ও সাইজ বেছে নিন।', 'boxer',
  (SELECT json_group_array(json_object(
    'src', CASE photo.type WHEN 'text' THEN photo.value ELSE COALESCE(json_extract(photo.value, '$.src'), json_extract(photo.value, '$.url')) END,
    'alt', CASE photo.type WHEN 'text' THEN source.brand ELSE COALESCE(json_extract(photo.value, '$.alt'), source.brand) END,
    'kind', CASE photo.type WHEN 'text' THEN 'product' ELSE COALESCE(json_extract(photo.value, '$.kind'), 'product') END,
    'color', CASE WHEN photo.type = 'object' AND NULLIF(json_extract(photo.value, '$.color'), '') IS NOT NULL THEN source.brand || ' · ' || json_extract(photo.value, '$.color') END,
    'colors', json(CASE photo.type WHEN 'object' THEN (
      SELECT json_group_array(source.brand || ' · ' || value) FROM json_each(photo.value, '$.colors')
    ) ELSE '[]' END),
    'brand', source.brand
  )) FROM boxer_sources source, json_each(source.images) photo),
  1, fabric, care, size_guide
FROM boxer_sources ORDER BY id LIMIT 1;

INSERT INTO catalog_variant_product_history (variant_id, product_id)
SELECT v.id, v.product_id FROM variants v JOIN boxer_sources s ON s.id = v.product_id
WHERE v.pack_size = 3 ON CONFLICT DO NOTHING;

INSERT INTO product_swatches (product_id, color, swatch_body, swatch_band)
SELECT target.id, s.brand || ' · ' || ps.color, ps.swatch_body, ps.swatch_band
FROM product_swatches ps JOIN boxer_sources s ON s.id = ps.product_id
JOIN products target ON target.slug = 'boxer';

INSERT OR IGNORE INTO product_collections (product_id, collection_id)
SELECT target.id, pc.collection_id FROM product_collections pc
JOIN boxer_sources s ON s.id = pc.product_id JOIN products target ON target.slug = 'boxer';

UPDATE variants AS v SET
  product_id = (SELECT id FROM products WHERE slug = 'boxer'),
  brand = (SELECT brand FROM boxer_sources WHERE id = v.product_id),
  color = (SELECT brand FROM boxer_sources WHERE id = v.product_id) || ' · ' || v.color,
  price = 49900
WHERE v.pack_size = 3 AND v.product_id IN (SELECT id FROM boxer_sources);

UPDATE catalog_group_members AS m SET
  appearance = (SELECT brand FROM boxer_sources WHERE id = m.target_product_id) || ' · ' || m.appearance,
  target_product_id = (SELECT id FROM products WHERE slug = 'boxer')
WHERE target_product_id IN (SELECT id FROM boxer_sources);

INSERT INTO catalog_group_members (source_product_id, target_product_id, appearance)
SELECT s.id, target.id, '' FROM boxer_sources s JOIN products target ON target.slug = 'boxer';

UPDATE products SET active = 0 WHERE id IN (SELECT id FROM boxer_sources);
DROP TABLE boxer_sources;
