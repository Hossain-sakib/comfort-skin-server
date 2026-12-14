CREATE VIEW catalog_swatch_defaults AS
WITH palette(colour, body, band) AS (
  VALUES
    ('Navy with Tonal Waistband', '#14213c', '#14213c'),
    ('Light Heather Gray with Outline Waistband', '#c4c3c2', '#171c25'),
    ('Charcoal Heather with Green Outline Waistband', '#454549', '#16191e'),
    ('Light Heather Gray with Blue-Stripe Waistband', '#c4c3c2', '#18243b'),
    ('Black with Bright Blue Lettering', '#161616', '#151922'),
    ('Burgundy with Plum Waistband', '#622439', '#763d62'),
    ('Light Beige with Silver-Gray Waistband', '#ded0b8', '#c2c7cb'),
    ('Bright Red with Silver-Gray Waistband', '#bc172d', '#c2c7cb'),
    ('Near-Black with Gray Waistband Lettering', '#18191d', '#161f32'),
    ('Olive Green with Mauve Waistband', '#505637', '#865476'),
    ('Navy with Silver-Gray Waistband', '#14213c', '#c2c7cb'),
    ('Dark Navy with Royal Blue Waistband', '#111b30', '#244fb2'),
    ('Charcoal Heather with Red Waistband', '#454549', '#bc172d'),
    ('Sand Beige with Navy Waistband', '#d1b895', '#14213c'),
    ('Dark Navy with Bright Red Waistband', '#111b30', '#d21c30'),
    ('Heather Gray with Black Waistband', '#aaa9a7', '#171717'),
    ('Near-Black with Forest Green Waistband', '#171b23', '#274a3d'),
    ('Black with Black Waistband', '#171717', '#171717'),
    ('Taupe with Black Waistband', '#a18a7e', '#171717'),
    ('Light Heather Gray with Dusty Pink Waistband', '#c4c3c2', '#c3939c'),
    ('Tan with Tonal Waistband', '#bd9a7f', '#bd9a7f'),
    ('Dark Chocolate with Silver-White Waistband', '#49332d', '#e2e3e3'),
    ('Charcoal Gray with Peach Waistband', '#454549', '#e3ad90'),
    ('Lilac Spot Print with Cream Waistband', '#c0b7da', '#e8ddc1'),
    ('Olive Camouflage with Silver-Gray Waistband', '#505637', '#c2c7cb'),
    ('Black-and-White Check with Silver-Gray Waistband', '#333333', '#c2c7cb'),
    ('Black', '#1c1c1c', NULL),
    ('White', '#ffffff', NULL),
    ('Charcoal', '#414141', NULL),
    ('Grey', '#868686', NULL),
    ('Gray', '#868686', NULL),
    ('Navy', '#1d2b4c', NULL),
    ('Blue', '#3061aa', NULL),
    ('Brown', '#604134', NULL),
    ('Beige', '#b59775', NULL),
    ('Red', '#aa262f', NULL),
    ('Burgundy', '#662837', NULL),
    ('Green', '#466a46', NULL),
    ('Olive', '#5e6236', NULL),
    ('Purple', '#6b4685', NULL),
    ('Cream', '#faf1d8', NULL),
    ('Pink', '#ea97b8', NULL),
    ('Orange', '#f5862a', NULL),
    ('Yellow', '#f9d838', NULL)
)
SELECT colour, body, band FROM palette;

INSERT INTO product_swatches (product_id, color, swatch_body, swatch_band)
SELECT DISTINCT v.product_id, v.color, p.body, p.band
FROM variants v JOIN catalog_swatch_defaults p ON p.colour = v.color COLLATE NOCASE
WHERE TRUE
ON CONFLICT (product_id, color) DO UPDATE SET
  swatch_body = COALESCE(product_swatches.swatch_body, excluded.swatch_body),
  swatch_band = COALESCE(product_swatches.swatch_band, excluded.swatch_band);
