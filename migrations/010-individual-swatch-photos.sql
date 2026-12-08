UPDATE products SET images = json_insert(images, '$[#]', json('{"src": "/catalog/jockey-trunks-navy-tonal-studio.webp", "alt": "Navy with Tonal Waistband, studio front view", "kind": "product", "color": "Navy with Tonal Waistband"}'))
WHERE slug = 'jockey-trunks' AND NOT EXISTS (
 SELECT 1 FROM json_each(products.images)
 WHERE (CASE WHEN type = 'object' THEN json_extract(value, '$.color') END) = 'Navy with Tonal Waistband'
    OR (CASE WHEN type = 'object' THEN json_extract(value, '$.src') END) = '/catalog/jockey-trunks-navy-tonal-studio.webp'
);

UPDATE products SET images = json_insert(images, '$[#]', json('{"src": "/catalog/jockey-trunks-light-gray-outline-studio.webp", "alt": "Light Heather Gray with Outline Waistband, studio front view", "kind": "product", "color": "Light Heather Gray with Outline Waistband"}'))
WHERE slug = 'jockey-trunks' AND NOT EXISTS (
 SELECT 1 FROM json_each(products.images)
 WHERE (CASE WHEN type = 'object' THEN json_extract(value, '$.color') END) = 'Light Heather Gray with Outline Waistband'
    OR (CASE WHEN type = 'object' THEN json_extract(value, '$.src') END) = '/catalog/jockey-trunks-light-gray-outline-studio.webp'
);

UPDATE products SET images = json_insert(images, '$[#]', json('{"src": "/catalog/jockey-trunks-charcoal-green-outline-studio.webp", "alt": "Charcoal Heather with Green Outline Waistband, studio front view", "kind": "product", "color": "Charcoal Heather with Green Outline Waistband"}'))
WHERE slug = 'jockey-trunks' AND NOT EXISTS (
 SELECT 1 FROM json_each(products.images)
 WHERE (CASE WHEN type = 'object' THEN json_extract(value, '$.color') END) = 'Charcoal Heather with Green Outline Waistband'
    OR (CASE WHEN type = 'object' THEN json_extract(value, '$.src') END) = '/catalog/jockey-trunks-charcoal-green-outline-studio.webp'
);

UPDATE products SET images = json_insert(images, '$[#]', json('{"src": "/catalog/jockey-trunks-light-gray-blue-stripe-studio.webp", "alt": "Light Heather Gray with Blue-Stripe Waistband, studio front view", "kind": "product", "color": "Light Heather Gray with Blue-Stripe Waistband"}'))
WHERE slug = 'jockey-trunks' AND NOT EXISTS (
 SELECT 1 FROM json_each(products.images)
 WHERE (CASE WHEN type = 'object' THEN json_extract(value, '$.color') END) = 'Light Heather Gray with Blue-Stripe Waistband'
    OR (CASE WHEN type = 'object' THEN json_extract(value, '$.src') END) = '/catalog/jockey-trunks-light-gray-blue-stripe-studio.webp'
);

UPDATE products SET images = json_insert(images, '$[#]', json('{"src": "/catalog/jockey-trunks-black-bright-blue-studio.webp", "alt": "Black with Bright Blue Lettering, studio front view", "kind": "product", "color": "Black with Bright Blue Lettering"}'))
WHERE slug = 'jockey-trunks' AND NOT EXISTS (
 SELECT 1 FROM json_each(products.images)
 WHERE (CASE WHEN type = 'object' THEN json_extract(value, '$.color') END) = 'Black with Bright Blue Lettering'
    OR (CASE WHEN type = 'object' THEN json_extract(value, '$.src') END) = '/catalog/jockey-trunks-black-bright-blue-studio.webp'
);

UPDATE products SET images = json_insert(images, '$[#]', json('{"src": "/catalog/jockey-trunks-burgundy-plum-studio.webp", "alt": "Burgundy with Plum Waistband, studio front view", "kind": "product", "color": "Burgundy with Plum Waistband"}'))
WHERE slug = 'jockey-trunks' AND NOT EXISTS (
 SELECT 1 FROM json_each(products.images)
 WHERE (CASE WHEN type = 'object' THEN json_extract(value, '$.color') END) = 'Burgundy with Plum Waistband'
    OR (CASE WHEN type = 'object' THEN json_extract(value, '$.src') END) = '/catalog/jockey-trunks-burgundy-plum-studio.webp'
);

UPDATE products SET images = json_insert(images, '$[#]', json('{"src": "/catalog/jockey-trunks-light-beige-silver-studio.webp", "alt": "Light Beige with Silver-Gray Waistband, studio front view", "kind": "product", "color": "Light Beige with Silver-Gray Waistband"}'))
WHERE slug = 'jockey-trunks' AND NOT EXISTS (
 SELECT 1 FROM json_each(products.images)
 WHERE (CASE WHEN type = 'object' THEN json_extract(value, '$.color') END) = 'Light Beige with Silver-Gray Waistband'
    OR (CASE WHEN type = 'object' THEN json_extract(value, '$.src') END) = '/catalog/jockey-trunks-light-beige-silver-studio.webp'
);

UPDATE products SET images = json_insert(images, '$[#]', json('{"src": "/catalog/jockey-trunks-bright-red-silver-studio.webp", "alt": "Bright Red with Silver-Gray Waistband, studio front view", "kind": "product", "color": "Bright Red with Silver-Gray Waistband"}'))
WHERE slug = 'jockey-trunks' AND NOT EXISTS (
 SELECT 1 FROM json_each(products.images)
 WHERE (CASE WHEN type = 'object' THEN json_extract(value, '$.color') END) = 'Bright Red with Silver-Gray Waistband'
    OR (CASE WHEN type = 'object' THEN json_extract(value, '$.src') END) = '/catalog/jockey-trunks-bright-red-silver-studio.webp'
);

UPDATE products SET images = json_insert(images, '$[#]', json('{"src": "/catalog/jockey-trunks-near-black-gray-logo-studio.webp", "alt": "Near-Black with Gray Waistband Lettering, studio front view", "kind": "product", "color": "Near-Black with Gray Waistband Lettering"}'))
WHERE slug = 'jockey-trunks' AND NOT EXISTS (
 SELECT 1 FROM json_each(products.images)
 WHERE (CASE WHEN type = 'object' THEN json_extract(value, '$.color') END) = 'Near-Black with Gray Waistband Lettering'
    OR (CASE WHEN type = 'object' THEN json_extract(value, '$.src') END) = '/catalog/jockey-trunks-near-black-gray-logo-studio.webp'
);

UPDATE products SET images = json_insert(images, '$[#]', json('{"src": "/catalog/jockey-trunks-olive-mauve-studio.webp", "alt": "Olive Green with Mauve Waistband, studio front view", "kind": "product", "color": "Olive Green with Mauve Waistband"}'))
WHERE slug = 'jockey-trunks' AND NOT EXISTS (
 SELECT 1 FROM json_each(products.images)
 WHERE (CASE WHEN type = 'object' THEN json_extract(value, '$.color') END) = 'Olive Green with Mauve Waistband'
    OR (CASE WHEN type = 'object' THEN json_extract(value, '$.src') END) = '/catalog/jockey-trunks-olive-mauve-studio.webp'
);

UPDATE products SET images = json_insert(images, '$[#]', json('{"src": "/catalog/tommy-hilfiger-trunks-navy-royal-blue-studio.webp", "alt": "Dark Navy with Royal Blue Waistband, studio front view", "kind": "product", "color": "Dark Navy with Royal Blue Waistband"}'))
WHERE slug = 'tommy-hilfiger-trunks' AND NOT EXISTS (
 SELECT 1 FROM json_each(products.images)
 WHERE (CASE WHEN type = 'object' THEN json_extract(value, '$.color') END) = 'Dark Navy with Royal Blue Waistband'
    OR (CASE WHEN type = 'object' THEN json_extract(value, '$.src') END) = '/catalog/tommy-hilfiger-trunks-navy-royal-blue-studio.webp'
);

UPDATE products SET images = json_insert(images, '$[#]', json('{"src": "/catalog/tommy-hilfiger-trunks-charcoal-red-studio.webp", "alt": "Charcoal Heather with Red Waistband, studio front view", "kind": "product", "color": "Charcoal Heather with Red Waistband"}'))
WHERE slug = 'tommy-hilfiger-trunks' AND NOT EXISTS (
 SELECT 1 FROM json_each(products.images)
 WHERE (CASE WHEN type = 'object' THEN json_extract(value, '$.color') END) = 'Charcoal Heather with Red Waistband'
    OR (CASE WHEN type = 'object' THEN json_extract(value, '$.src') END) = '/catalog/tommy-hilfiger-trunks-charcoal-red-studio.webp'
);

UPDATE products SET images = json_insert(images, '$[#]', json('{"src": "/catalog/tommy-hilfiger-trunks-sand-navy-studio.webp", "alt": "Sand Beige with Navy Waistband, studio front view", "kind": "product", "color": "Sand Beige with Navy Waistband"}'))
WHERE slug = 'tommy-hilfiger-trunks' AND NOT EXISTS (
 SELECT 1 FROM json_each(products.images)
 WHERE (CASE WHEN type = 'object' THEN json_extract(value, '$.color') END) = 'Sand Beige with Navy Waistband'
    OR (CASE WHEN type = 'object' THEN json_extract(value, '$.src') END) = '/catalog/tommy-hilfiger-trunks-sand-navy-studio.webp'
);

UPDATE products SET images = json_insert(images, '$[#]', json('{"src": "/catalog/tommy-hilfiger-trunks-navy-bright-red-studio.webp", "alt": "Dark Navy with Bright Red Waistband, studio front view", "kind": "product", "color": "Dark Navy with Bright Red Waistband"}'))
WHERE slug = 'tommy-hilfiger-trunks' AND NOT EXISTS (
 SELECT 1 FROM json_each(products.images)
 WHERE (CASE WHEN type = 'object' THEN json_extract(value, '$.color') END) = 'Dark Navy with Bright Red Waistband'
    OR (CASE WHEN type = 'object' THEN json_extract(value, '$.src') END) = '/catalog/tommy-hilfiger-trunks-navy-bright-red-studio.webp'
);

UPDATE products SET images = json_insert(images, '$[#]', json('{"src": "/catalog/tommy-hilfiger-trunks-near-black-forest-green-studio.webp", "alt": "Near-Black with Forest Green Waistband, studio front view", "kind": "product", "color": "Near-Black with Forest Green Waistband"}'))
WHERE slug = 'tommy-hilfiger-trunks' AND NOT EXISTS (
 SELECT 1 FROM json_each(products.images)
 WHERE (CASE WHEN type = 'object' THEN json_extract(value, '$.color') END) = 'Near-Black with Forest Green Waistband'
    OR (CASE WHEN type = 'object' THEN json_extract(value, '$.src') END) = '/catalog/tommy-hilfiger-trunks-near-black-forest-green-studio.webp'
);

UPDATE products SET images = json_insert(images, '$[#]', json('{"src": "/catalog/calvin-klein-trunks-taupe-black-studio.webp", "alt": "Taupe with Black Waistband, studio front view", "kind": "product", "color": "Taupe with Black Waistband"}'))
WHERE slug = 'calvin-klein-trunks' AND NOT EXISTS (
 SELECT 1 FROM json_each(products.images)
 WHERE (CASE WHEN type = 'object' THEN json_extract(value, '$.color') END) = 'Taupe with Black Waistband'
    OR (CASE WHEN type = 'object' THEN json_extract(value, '$.src') END) = '/catalog/calvin-klein-trunks-taupe-black-studio.webp'
);

UPDATE products SET images = json_insert(images, '$[#]', json('{"src": "/catalog/calvin-klein-trunks-light-gray-dusty-pink-studio.webp", "alt": "Light Heather Gray with Dusty Pink Waistband, studio front view", "kind": "product", "color": "Light Heather Gray with Dusty Pink Waistband"}'))
WHERE slug = 'calvin-klein-trunks' AND NOT EXISTS (
 SELECT 1 FROM json_each(products.images)
 WHERE (CASE WHEN type = 'object' THEN json_extract(value, '$.color') END) = 'Light Heather Gray with Dusty Pink Waistband'
    OR (CASE WHEN type = 'object' THEN json_extract(value, '$.src') END) = '/catalog/calvin-klein-trunks-light-gray-dusty-pink-studio.webp'
);

UPDATE products SET images = json_insert(images, '$[#]', json('{"src": "/catalog/calvin-klein-trunks-tan-tan-studio.webp", "alt": "Tan with Tonal Waistband, studio front view", "kind": "product", "color": "Tan with Tonal Waistband"}'))
WHERE slug = 'calvin-klein-trunks' AND NOT EXISTS (
 SELECT 1 FROM json_each(products.images)
 WHERE (CASE WHEN type = 'object' THEN json_extract(value, '$.color') END) = 'Tan with Tonal Waistband'
    OR (CASE WHEN type = 'object' THEN json_extract(value, '$.src') END) = '/catalog/calvin-klein-trunks-tan-tan-studio.webp'
);

UPDATE products SET images = json_insert(images, '$[#]', json('{"src": "/catalog/calvin-klein-trunks-chocolate-silver-white-studio.webp", "alt": "Dark Chocolate with Silver-White Waistband, studio front view", "kind": "product", "color": "Dark Chocolate with Silver-White Waistband"}'))
WHERE slug = 'calvin-klein-trunks' AND NOT EXISTS (
 SELECT 1 FROM json_each(products.images)
 WHERE (CASE WHEN type = 'object' THEN json_extract(value, '$.color') END) = 'Dark Chocolate with Silver-White Waistband'
    OR (CASE WHEN type = 'object' THEN json_extract(value, '$.src') END) = '/catalog/calvin-klein-trunks-chocolate-silver-white-studio.webp'
);

UPDATE products SET images = json_insert(images, '$[#]', json('{"src": "/catalog/calvin-klein-trunks-charcoal-peach-studio.webp", "alt": "Charcoal Gray with Peach Waistband, studio front view", "kind": "product", "color": "Charcoal Gray with Peach Waistband"}'))
WHERE slug = 'calvin-klein-trunks' AND NOT EXISTS (
 SELECT 1 FROM json_each(products.images)
 WHERE (CASE WHEN type = 'object' THEN json_extract(value, '$.color') END) = 'Charcoal Gray with Peach Waistband'
    OR (CASE WHEN type = 'object' THEN json_extract(value, '$.src') END) = '/catalog/calvin-klein-trunks-charcoal-peach-studio.webp'
);

UPDATE products SET images = json_insert(images, '$[#]', json('{"src": "/catalog/calvin-klein-trunks-lilac-spots-cream-studio.webp", "alt": "Lilac Spot Print with Cream Waistband, studio front view", "kind": "product", "color": "Lilac Spot Print with Cream Waistband"}'))
WHERE slug = 'calvin-klein-trunks' AND NOT EXISTS (
 SELECT 1 FROM json_each(products.images)
 WHERE (CASE WHEN type = 'object' THEN json_extract(value, '$.color') END) = 'Lilac Spot Print with Cream Waistband'
    OR (CASE WHEN type = 'object' THEN json_extract(value, '$.src') END) = '/catalog/calvin-klein-trunks-lilac-spots-cream-studio.webp'
);

UPDATE products SET images = json_insert(images, '$[#]', json('{"src": "/catalog/calvin-klein-trunks-olive-camouflage-silver-studio.webp", "alt": "Olive Camouflage with Silver-Gray Waistband, studio front view", "kind": "product", "color": "Olive Camouflage with Silver-Gray Waistband"}'))
WHERE slug = 'calvin-klein-trunks' AND NOT EXISTS (
 SELECT 1 FROM json_each(products.images)
 WHERE (CASE WHEN type = 'object' THEN json_extract(value, '$.color') END) = 'Olive Camouflage with Silver-Gray Waistband'
    OR (CASE WHEN type = 'object' THEN json_extract(value, '$.src') END) = '/catalog/calvin-klein-trunks-olive-camouflage-silver-studio.webp'
);

UPDATE products SET images = json_insert(images, '$[#]', json('{"src": "/catalog/calvin-klein-trunks-black-white-check-silver-studio.webp", "alt": "Black-and-White Check with Silver-Gray Waistband, studio front view", "kind": "product", "color": "Black-and-White Check with Silver-Gray Waistband"}'))
WHERE slug = 'calvin-klein-trunks' AND NOT EXISTS (
 SELECT 1 FROM json_each(products.images)
 WHERE (CASE WHEN type = 'object' THEN json_extract(value, '$.color') END) = 'Black-and-White Check with Silver-Gray Waistband'
    OR (CASE WHEN type = 'object' THEN json_extract(value, '$.src') END) = '/catalog/calvin-klein-trunks-black-white-check-silver-studio.webp'
);
