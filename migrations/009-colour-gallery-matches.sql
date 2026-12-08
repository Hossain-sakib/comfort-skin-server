UPDATE products SET images = (
 SELECT json_group_array(json(CASE WHEN type = 'object' THEN
   CASE WHEN json_extract(value, '$.src') = '/catalog/jockey-classic-colours.webp' THEN json_set(value, '$.colors', json('["Navy with Tonal Waistband", "Light Heather Gray with Outline Waistband", "Charcoal Heather with Green Outline Waistband", "Light Heather Gray with Blue-Stripe Waistband", "Black with Bright Blue Lettering"]')) ELSE value END
   WHEN type = 'text' THEN json_quote(value) ELSE value END))
 FROM json_each(products.images)
) WHERE slug = 'jockey-trunks';
UPDATE products SET images = json_insert(images, '$[#]', json('{"src": "/catalog/jockey-classic-colours.webp", "alt": "Jockey classic colour range", "kind": "product", "colors": ["Navy with Tonal Waistband", "Light Heather Gray with Outline Waistband", "Charcoal Heather with Green Outline Waistband", "Light Heather Gray with Blue-Stripe Waistband", "Black with Bright Blue Lettering"]}'))
 WHERE slug = 'jockey-trunks' AND NOT EXISTS (
 SELECT 1 FROM json_each(products.images) WHERE (CASE WHEN type = 'object' THEN json_extract(value, '$.src') END) = '/catalog/jockey-classic-colours.webp'
 );

UPDATE products SET images = (
 SELECT json_group_array(json(CASE WHEN type = 'object' THEN
   CASE WHEN json_extract(value, '$.src') = '/catalog/jockey-contrast-colours.webp' THEN json_set(value, '$.colors', json('["Burgundy with Plum Waistband", "Light Beige with Silver-Gray Waistband", "Bright Red with Silver-Gray Waistband", "Near-Black with Gray Waistband Lettering", "Olive Green with Mauve Waistband", "Navy with Silver-Gray Waistband"]')) ELSE value END
   WHEN type = 'text' THEN json_quote(value) ELSE value END))
 FROM json_each(products.images)
) WHERE slug = 'jockey-trunks';
UPDATE products SET images = json_insert(images, '$[#]', json('{"src": "/catalog/jockey-contrast-colours.webp", "alt": "Jockey contrast colour range", "kind": "product", "colors": ["Burgundy with Plum Waistband", "Light Beige with Silver-Gray Waistband", "Bright Red with Silver-Gray Waistband", "Near-Black with Gray Waistband Lettering", "Olive Green with Mauve Waistband", "Navy with Silver-Gray Waistband"]}'))
 WHERE slug = 'jockey-trunks' AND NOT EXISTS (
 SELECT 1 FROM json_each(products.images) WHERE (CASE WHEN type = 'object' THEN json_extract(value, '$.src') END) = '/catalog/jockey-contrast-colours.webp'
 );

UPDATE products SET images = (
 SELECT json_group_array(json(CASE WHEN type = 'object' THEN
   CASE WHEN json_extract(value, '$.src') = '/catalog/tommy-contrast-colours.webp' THEN json_set(value, '$.colors', json('["Dark Navy with Royal Blue Waistband", "Charcoal Heather with Red Waistband", "Sand Beige with Navy Waistband", "Dark Navy with Bright Red Waistband", "Heather Gray with Black Waistband", "Near-Black with Forest Green Waistband"]')) ELSE value END
   WHEN type = 'text' THEN json_quote(value) ELSE value END))
 FROM json_each(products.images)
) WHERE slug = 'tommy-hilfiger-trunks';
UPDATE products SET images = json_insert(images, '$[#]', json('{"src": "/catalog/tommy-contrast-colours.webp", "alt": "Tommy Hilfiger contrast colour range", "kind": "product", "colors": ["Dark Navy with Royal Blue Waistband", "Charcoal Heather with Red Waistband", "Sand Beige with Navy Waistband", "Dark Navy with Bright Red Waistband", "Heather Gray with Black Waistband", "Near-Black with Forest Green Waistband"]}'))
 WHERE slug = 'tommy-hilfiger-trunks' AND NOT EXISTS (
 SELECT 1 FROM json_each(products.images) WHERE (CASE WHEN type = 'object' THEN json_extract(value, '$.src') END) = '/catalog/tommy-contrast-colours.webp'
 );

UPDATE products SET images = (
 SELECT json_group_array(json(CASE WHEN type = 'object' THEN
   CASE WHEN json_extract(value, '$.src') = '/catalog/calvin-solid-colours.webp' THEN json_set(value, '$.colors', json('["Black with Black Waistband", "Taupe with Black Waistband", "Light Heather Gray with Dusty Pink Waistband", "Tan with Tonal Waistband", "Dark Chocolate with Silver-White Waistband", "Charcoal Gray with Peach Waistband"]')) ELSE value END
   WHEN type = 'text' THEN json_quote(value) ELSE value END))
 FROM json_each(products.images)
) WHERE slug = 'calvin-klein-trunks';
UPDATE products SET images = json_insert(images, '$[#]', json('{"src": "/catalog/calvin-solid-colours.webp", "alt": "Calvin Klein solid colour range", "kind": "product", "colors": ["Black with Black Waistband", "Taupe with Black Waistband", "Light Heather Gray with Dusty Pink Waistband", "Tan with Tonal Waistband", "Dark Chocolate with Silver-White Waistband", "Charcoal Gray with Peach Waistband"]}'))
 WHERE slug = 'calvin-klein-trunks' AND NOT EXISTS (
 SELECT 1 FROM json_each(products.images) WHERE (CASE WHEN type = 'object' THEN json_extract(value, '$.src') END) = '/catalog/calvin-solid-colours.webp'
 );

UPDATE products SET images = (
 SELECT json_group_array(json(CASE WHEN type = 'object' THEN
   CASE WHEN json_extract(value, '$.src') = '/catalog/calvin-prints.webp' THEN json_set(value, '$.colors', json('["Lilac Spot Print with Cream Waistband", "Olive Camouflage with Silver-Gray Waistband", "Black-and-White Check with Silver-Gray Waistband"]')) ELSE value END
   WHEN type = 'text' THEN json_quote(value) ELSE value END))
 FROM json_each(products.images)
) WHERE slug = 'calvin-klein-trunks';
UPDATE products SET images = json_insert(images, '$[#]', json('{"src": "/catalog/calvin-prints.webp", "alt": "Calvin Klein printed colour range", "kind": "product", "colors": ["Lilac Spot Print with Cream Waistband", "Olive Camouflage with Silver-Gray Waistband", "Black-and-White Check with Silver-Gray Waistband"]}'))
 WHERE slug = 'calvin-klein-trunks' AND NOT EXISTS (
 SELECT 1 FROM json_each(products.images) WHERE (CASE WHEN type = 'object' THEN json_extract(value, '$.src') END) = '/catalog/calvin-prints.webp'
 );
