UPDATE products SET images = (
 SELECT json_group_array(json(CASE WHEN type = 'object' THEN
   CASE WHEN json_extract(value, '$.src') = '/catalog/jockey-navy-silver.webp' THEN json_set(value, '$.alt', 'Navy Jockey trunks with a silver-gray waistband, studio front view', '$.color', 'Navy with Silver-Gray Waistband') ELSE value END
   WHEN type = 'text' THEN json_quote(value) ELSE value END))
 FROM json_each(products.images)
) WHERE slug = 'jockey-trunks';

UPDATE products SET images = (
 SELECT json_group_array(json(CASE WHEN type = 'object' THEN
   CASE WHEN json_extract(value, '$.src') = '/catalog/tommy-heather-gray.webp' THEN json_set(value, '$.alt', 'Heather gray Tommy Hilfiger trunks, studio front view', '$.color', 'Heather Gray with Black Waistband') ELSE value END
   WHEN type = 'text' THEN json_quote(value) ELSE value END))
 FROM json_each(products.images)
) WHERE slug = 'tommy-hilfiger-trunks';

UPDATE products SET images = (
 SELECT json_group_array(json(CASE WHEN type = 'object' THEN
   CASE WHEN json_extract(value, '$.src') = '/catalog/calvin-black.webp' THEN json_set(value, '$.alt', 'Black Calvin Klein trunks, studio front view', '$.color', 'Black with Black Waistband') ELSE value END
   WHEN type = 'text' THEN json_quote(value) ELSE value END))
 FROM json_each(products.images)
) WHERE slug = 'calvin-klein-trunks';
