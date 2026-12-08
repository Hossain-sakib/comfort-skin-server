UPDATE products
SET images = (
  SELECT json_group_array(json(CASE WHEN type = 'text' THEN json_quote(value) ELSE value END))
  FROM json_each(products.images)
  WHERE (CASE WHEN type = 'object' THEN json_extract(value, '$.src') END)
    IS NOT '/catalog/jockey-classic-colours.webp'
)
WHERE slug = 'jockey-trunks';
