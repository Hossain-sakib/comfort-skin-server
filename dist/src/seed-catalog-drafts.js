import { existsSync, readFileSync, statSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { changeStock } from "./commerce/stock.js";
import { getConfig } from "./config.js";
import { all, audit, migrate, one, openDatabase, run, transaction } from "./db.js";
const brands = [
    {
        slug: 'jockey',
        name: 'Jockey',
        appearances: [
            ['navy-tonal', 'Navy with Tonal Waistband', 'Navy fabric with a dark navy waistband and tonal JOCKEY lettering.'],
            ['light-gray-outline', 'Light Heather Gray with Outline Waistband', 'Light heather gray fabric with oversized light-gray outline lettering on a dark waistband.'],
            ['charcoal-green-outline', 'Charcoal Heather with Green Outline Waistband', 'Charcoal heather fabric with oversized green outline lettering on a dark waistband.'],
            ['light-gray-blue-stripe', 'Light Heather Gray with Blue-Stripe Waistband', 'Light heather gray fabric with small gray lettering and a thin blue stripe on a dark waistband.'],
            ['black-bright-blue', 'Black with Bright Blue Lettering', 'Black fabric with oversized bright blue lettering on a dark waistband.'],
            ['burgundy-plum', 'Burgundy with Plum Waistband', 'Burgundy fabric with a plum waistband and black lettering.'],
            ['light-beige-silver', 'Light Beige with Silver-Gray Waistband', 'Light beige fabric with a silver-gray waistband and black lettering.'],
            ['bright-red-silver', 'Bright Red with Silver-Gray Waistband', 'Bright red fabric with a silver-gray waistband and black lettering.'],
            ['near-black-gray-logo', 'Near-Black with Gray Waistband Lettering', 'Near-black fabric with a dark navy waistband and small light-gray lettering.'],
            ['olive-mauve', 'Olive Green with Mauve Waistband', 'Olive green fabric with a mauve-plum waistband and black lettering.'],
            ['navy-silver', 'Navy with Silver-Gray Waistband', 'Navy blue fabric with a silver-gray waistband and black lettering.'],
        ],
    },
    {
        slug: 'tommy-hilfiger',
        name: 'Tommy Hilfiger',
        appearances: [
            ['navy-royal-blue', 'Dark Navy with Royal Blue Waistband', 'Dark navy fabric with a royal blue waistband, white lettering and white edge stripes.'],
            ['charcoal-red', 'Charcoal Heather with Red Waistband', 'Charcoal heather fabric with a red waistband, white lettering and a flag detail.'],
            ['sand-navy', 'Sand Beige with Navy Waistband', 'Sand beige fabric with a dark navy waistband, white lettering and white edge stripes.'],
            ['navy-bright-red', 'Dark Navy with Bright Red Waistband', 'Dark navy fabric with a bright red waistband, white lettering and a flag detail.'],
            ['heather-gray-black', 'Heather Gray with Black Waistband', 'Heather gray fabric with a black waistband, white lettering and a flag detail.'],
            ['near-black-forest-green', 'Near-Black with Forest Green Waistband', 'Very dark navy fabric with a forest green waistband, white lettering and a flag detail.'],
        ],
    },
    {
        slug: 'calvin-klein',
        name: 'Calvin Klein',
        appearances: [
            ['black-black', 'Black with Black Waistband', 'Black fabric with a black waistband and light-gray lettering.'],
            ['taupe-black', 'Taupe with Black Waistband', 'Taupe fabric with a black waistband and light-gray lettering.'],
            ['light-gray-dusty-pink', 'Light Heather Gray with Dusty Pink Waistband', 'Light heather gray fabric with a dusty pink waistband and pale lettering.'],
            ['tan-tan', 'Tan with Tonal Waistband', 'Tan fabric with a matching waistband and pale lettering.'],
            ['chocolate-silver-white', 'Dark Chocolate with Silver-White Waistband', 'Dark chocolate brown fabric with a silver-white waistband and taupe lettering.'],
            ['charcoal-peach', 'Charcoal Gray with Peach Waistband', 'Charcoal gray fabric with a peach waistband and orange lettering.'],
            ['lilac-spots-cream', 'Lilac Spot Print with Cream Waistband', 'Lilac fabric with darker lilac spots and a cream waistband with gray lettering.'],
            ['olive-camouflage-silver', 'Olive Camouflage with Silver-Gray Waistband', 'Olive-and-black camouflage fabric with a silver-gray waistband and oversized white lettering.'],
            ['black-white-check-silver', 'Black-and-White Check with Silver-Gray Waistband', 'Black-and-white check fabric with a silver-gray waistband, oversized navy lettering and a blue top edge.'],
        ],
    },
];
const importAction = 'seed_catalog_draft';
export const catalogPreviewAction = 'publish_catalog_preview';
const openingPieces = 10_000;
const unitPrice = 10_000;
const threePiecePacks = Math.floor(openingPieces / 2 / 3);
const openingPacks = [
    { packSize: 1, suffix: 'SINGLE', quantity: openingPieces - threePiecePacks * 3 },
    { packSize: 3, suffix: 'BOX3', quantity: threePiecePacks },
];
export const unassignedCatalogSize = 'Size to confirm';
const launchSizes = ['S', 'M', 'L', 'XL', 'XXL'];
function importedId(db, entity, sourceSlug) {
    return one(db, `SELECT CAST(entity_id AS INTEGER) AS id FROM audit_log
    WHERE entity = ? AND action = ? AND json_extract(details, '$.sourceSlug') = ? LIMIT 1`, entity, importAction, sourceSlug)?.id;
}
function draftGroupId(db, table, slug, name, actorId) {
    const entity = table === 'categories' ? 'category' : 'collection';
    const recordedId = importedId(db, entity, slug);
    if (recordedId && one(db, `SELECT id FROM ${table} WHERE id = ?`, recordedId))
        return recordedId;
    const existing = one(db, `SELECT id FROM ${table} WHERE slug = ?`, slug);
    if (existing)
        return existing.id;
    const result = run(db, `INSERT INTO ${table} (slug, name, active) VALUES (?, ?, 0)`, slug, name);
    const id = Number(result.lastInsertRowid);
    audit(db, { actorId, action: importAction, entity, entityId: id, details: { sourceSlug: slug } });
    return id;
}
function openingStockLocation(db, actorId) {
    const code = 'CATALOG-OPENING';
    const recordedId = importedId(db, 'location', code);
    if (recordedId && one(db, 'SELECT id FROM locations WHERE id = ?', recordedId))
        return recordedId;
    const existing = one(db, 'SELECT id FROM locations WHERE code = ?', code);
    if (existing)
        return existing.id;
    const id = Number(run(db, 'INSERT INTO locations (code, name) VALUES (?, ?)', code, 'Catalog opening stock').lastInsertRowid);
    audit(db, { actorId, action: importAction, entity: 'location', entityId: id, details: { sourceSlug: code } });
    return id;
}
export function seedCatalogDrafts(db, actorId) {
    return transaction(db, () => {
        const categoryId = draftGroupId(db, 'categories', 'mens-trunks', 'Men’s Trunks', actorId);
        let locationId;
        let created = 0;
        for (const brand of brands) {
            const collectionId = draftGroupId(db, 'collections', `brand-${brand.slug}`, brand.name, actorId);
            for (const [colorSlug, colorName, description] of brand.appearances) {
                const sourceSlug = `${brand.slug}-trunks-${colorSlug}`;
                // The import audit key remains stable when staff change a listing's slug.
                if (importedId(db, 'product', sourceSlug))
                    continue;
                const product = one(db, `INSERT INTO products
          (category_id, slug, name, description, product_type, active, demo)
          VALUES (?, ?, ?, ?, 'trunk', 0, 0)
          ON CONFLICT(slug) DO NOTHING RETURNING id`, categoryId, sourceSlug, `${brand.name} Men’s Trunks – ${colorName}`, description);
                if (!product)
                    continue;
                run(db, 'INSERT INTO product_collections (product_id, collection_id) VALUES (?, ?)', product.id, collectionId);
                locationId ??= openingStockLocation(db, actorId);
                for (const { packSize, suffix, quantity } of openingPacks) {
                    const sku = `CS-${product.id}-${suffix}`;
                    const variantId = Number(run(db, `INSERT INTO variants (product_id, sku, color, size, pack_size, price, active)
            VALUES (?, ?, ?, ?, ?, ?, 0)`, product.id, sku, colorName, unassignedCatalogSize, packSize, unitPrice * packSize).lastInsertRowid);
                    changeStock(db, { actorId, variantId, locationId, onHandDelta: quantity, reservedDelta: 0, reason: 'catalog_opening_stock' });
                }
                audit(db, { actorId, action: importAction, entity: 'product', entityId: product.id, details: { sourceSlug } });
                created += 1;
            }
        }
        return created;
    });
}
function allocateOpeningSizes(db, productId, actorId) {
    const inventory = all(db, `SELECT v.*, s.source_product_id FROM variants v
    JOIN variant_catalog_sources s ON s.variant_id = v.id
    WHERE v.product_id = ? AND v.active = 0 AND v.size = ?
      AND NOT EXISTS (SELECT 1 FROM variants existing WHERE existing.product_id = v.product_id AND existing.color = v.color AND existing.pack_size = v.pack_size AND existing.size <> ?)
      AND NOT EXISTS (SELECT 1 FROM stock WHERE variant_id = v.id AND reserved > 0)`, productId, unassignedCatalogSize, unassignedCatalogSize);
    for (const variant of inventory) {
        const balances = all(db, 'SELECT location_id, on_hand FROM stock WHERE variant_id = ?', variant.id);
        const sizes = launchSizes.map((size, index) => {
            if (index === 0) {
                run(db, 'UPDATE variants SET size = ?, active = 1 WHERE id = ?', size, variant.id);
                return variant.id;
            }
            const id = Number(run(db, `INSERT INTO variants (product_id, sku, color, size, pack_size, price, active)
        VALUES (?, ?, ?, ?, ?, ?, 1)`, productId, `${variant.sku}-${size}`, variant.color, size, variant.pack_size, variant.price).lastInsertRowid);
            run(db, 'INSERT INTO variant_catalog_sources (variant_id, source_product_id) VALUES (?, ?)', id, variant.source_product_id);
            return id;
        });
        for (const balance of balances) {
            const base = Math.floor(balance.on_hand / sizes.length);
            const extra = balance.on_hand % sizes.length;
            const reason = 'catalog_size_allocation';
            const retained = base + Number(extra > 0);
            if (balance.on_hand > retained)
                changeStock(db, { variantId: variant.id, locationId: balance.location_id, onHandDelta: retained - balance.on_hand, reservedDelta: 0, actorId, reason });
            sizes.slice(1).forEach((id, index) => {
                const onHandDelta = base + Number(index + 1 < extra);
                if (onHandDelta)
                    changeStock(db, { variantId: id, locationId: balance.location_id, onHandDelta, reservedDelta: 0, actorId, reason });
            });
        }
        audit(db, { actorId, action: 'allocate_catalog_sizes', entity: 'variant', entityId: variant.id, details: { sizes: launchSizes } });
    }
    return inventory.length;
}
export function groupCatalogTrunks(db, releaseGallery = {}) {
    return transaction(db, () => {
        seedCatalogDrafts(db);
        const categoryId = draftGroupId(db, 'categories', 'mens-trunks', 'Men’s Trunks');
        let created = 0;
        let grouped = 0;
        let published = 0;
        let allocated = 0;
        for (const brand of brands) {
            const family = `${brand.slug}-trunks`;
            const collectionId = draftGroupId(db, 'collections', `brand-${brand.slug}`, brand.name);
            const members = brand.appearances.flatMap(([slug, color]) => {
                const id = importedId(db, 'product', `${family}-${slug}`);
                const row = id ? one(db, `SELECT p.id, p.images, p.fabric, p.care, p.size_guide, p.featured
          FROM products p WHERE p.id = ? AND p.demo = 0
          AND NOT EXISTS (SELECT 1 FROM catalog_group_members m WHERE m.source_product_id = p.id)`, id) : undefined;
                return row ? [{ ...row, color }] : [];
            });
            let parent = importedId(db, 'product', family);
            if (!parent) {
                const first = members[0];
                if (!first)
                    continue;
                const shared = (key) => members.every((member) => member[key] === first[key]) ? first[key] : '';
                const insert = run(db, `INSERT INTO products (category_id, slug, name, description, product_type, active, featured, fabric, care, size_guide)
          VALUES (?, ?, ?, ?, 'trunk', 0, ?, ?, ?, ?)`, categoryId, family, `${brand.name} Men’s Trunks`, `${brand.name} export-quality men’s trunks in single pairs and boxes of three. Choose a colour and size to see available packs.`, Number(members.some((member) => member.featured)), shared('fabric'), shared('care'), shared('size_guide'));
                parent = Number(insert.lastInsertRowid);
                run(db, 'INSERT INTO product_collections (product_id, collection_id) VALUES (?, ?)', parent, collectionId);
                audit(db, { action: importAction, entity: 'product', entityId: parent, details: { sourceSlug: family } });
                created += 1;
            }
            const parentImages = one(db, 'SELECT images FROM products WHERE id = ?', parent);
            if (!parentImages)
                continue;
            const gallery = JSON.parse(parentImages.images);
            for (const member of members) {
                const images = JSON.parse(member.images);
                for (const image of images) {
                    const source = typeof image === 'string' ? { src: image } : image;
                    const src = source.src ?? source.url;
                    const color = source.color || (source.kind === 'packaging' ? undefined : member.color);
                    if (!src || gallery.some((existing) => (existing.src ?? existing.url) === src && existing.color === color))
                        continue;
                    gallery.push({ src, alt: source.alt || `${brand.name} ${source.kind === 'packaging' ? 'box' : member.color}`, kind: source.kind ?? 'product', color });
                }
                run(db, `INSERT INTO catalog_group_members (source_product_id, target_product_id, appearance) VALUES (?, ?, ?)`, member.id, parent, member.color);
                run(db, `INSERT INTO variant_catalog_sources (variant_id, source_product_id) SELECT id, product_id FROM variants WHERE product_id = ?`, member.id);
                run(db, 'UPDATE variants SET product_id = ? WHERE product_id = ?', parent, member.id);
                run(db, 'UPDATE products SET active = 0 WHERE id = ?', member.id);
                audit(db, { action: 'group_catalog_listing', entity: 'product', entityId: member.id, details: { targetProductId: parent } });
                grouped += 1;
            }
            const photos = releaseGallery[family];
            if (photos?.length && !one(db, `SELECT 1 FROM audit_log WHERE entity = 'product' AND entity_id = ? AND action = 'catalog_launch_gallery'`, String(parent))) {
                const existing = new Set(gallery.map((entry) => entry.src ?? entry.url));
                gallery.unshift(...photos.filter((photo) => !existing.has(photo.src ?? photo.url)));
                audit(db, { action: 'catalog_launch_gallery', entity: 'product', entityId: parent, details: { photos: gallery.length } });
            }
            if (members.length || photos?.length)
                run(db, 'UPDATE products SET images = ? WHERE id = ?', JSON.stringify(gallery), parent);
            if (!one(db, `SELECT 1 FROM audit_log WHERE entity = 'product' AND entity_id = ? AND action = 'publish_grouped_catalog'`, String(parent))) {
                allocated += allocateOpeningSizes(db, parent);
                run(db, 'UPDATE categories SET active = 1 WHERE id = ?', categoryId);
                run(db, 'UPDATE collections SET active = 1 WHERE id = ?', collectionId);
                run(db, 'UPDATE products SET active = 1 WHERE id = ?', parent);
                audit(db, { action: 'publish_grouped_catalog', entity: 'product', entityId: parent });
                published += 1;
            }
        }
        return { created, grouped, published, allocated };
    });
}
const waistbandGroups = [
    ['jockey', [
            ['classic', 'Classic Logo Waistband', ['navy-tonal', 'burgundy-plum', 'light-beige-silver', 'bright-red-silver', 'near-black-gray-logo', 'olive-mauve', 'navy-silver']],
            ['outline', 'Outline Logo Waistband', ['light-gray-outline', 'charcoal-green-outline']],
            ['stripe', 'Fine Stripe Waistband', ['light-gray-blue-stripe']],
            ['bold', 'Bold Logo Waistband', ['black-bright-blue']],
        ]],
    ['tommy-hilfiger', [
            ['flag', 'Flag Logo Waistband', ['charcoal-red', 'navy-bright-red', 'heather-gray-black', 'near-black-forest-green']],
            ['striped', 'Striped Logo Waistband', ['navy-royal-blue', 'sand-navy']],
        ]],
    ['calvin-klein', [
            ['signature', 'Signature Logo Waistband', ['black-black', 'taupe-black', 'light-gray-dusty-pink', 'tan-tan', 'chocolate-silver-white', 'charcoal-peach']],
            ['printed', 'Bold Logo Prints', ['olive-camouflage-silver', 'black-white-check-silver']],
            ['small-logo', 'Small Logo Waistband', ['lilac-spots-cream']],
        ]],
];
/** Release upgrade. Retains SKU IDs and leaves staff edits alone on repeat runs. */
export function splitCatalogByWaistband(db) {
    return transaction(db, () => {
        let count = 0;
        for (const [brandSlug, groups] of waistbandGroups) {
            const brand = brands.find((item) => item.slug === brandSlug);
            const family = brandSlug + '-trunks';
            const parent = importedId(db, 'product', family);
            if (!parent || one(db, "SELECT 1 FROM audit_log WHERE action = 'split_waistband_catalog' AND entity = 'product' AND entity_id = ?", String(parent)))
                continue;
            const row = one(db, 'SELECT id, slug, images FROM products WHERE id = ?', parent);
            if (!row)
                continue;
            const originalPhotos = JSON.parse(row.images);
            const parentColors = all(db, 'SELECT DISTINCT color FROM variants WHERE product_id = ?', parent).map((item) => item.color);
            for (const [index, [group, title, appearances]] of groups.entries()) {
                const origins = new Set();
                const knownColors = new Set();
                for (const appearance of appearances) {
                    const origin = importedId(db, 'product', family + '-' + appearance);
                    if (origin)
                        origins.add(origin);
                    const color = brand.appearances.find(([key]) => key === appearance)?.[1];
                    if (color)
                        knownColors.add(color);
                }
                const variants = all(db, `
          SELECT v.id, v.color, vs.source_product_id FROM variants v LEFT JOIN variant_catalog_sources vs ON vs.variant_id = v.id
          WHERE v.product_id = ?`, parent).filter((variant) => variant.source_product_id ? origins.has(variant.source_product_id) : knownColors.has(variant.color));
                if (!variants.length)
                    continue;
                const colors = new Set([...knownColors, ...variants.map((variant) => variant.color)]);
                if (!index)
                    for (const color of parentColors) {
                        if (!brand.appearances.some(([, known]) => known === color))
                            colors.add(color);
                    }
                const photos = originalPhotos.filter((entry) => {
                    if (typeof entry === 'string')
                        return index === 0;
                    if (entry.kind === 'packaging') {
                        if (brandSlug !== 'calvin-klein')
                            return true;
                        const src = entry.src ?? entry.url ?? '';
                        return !src.includes('calvin-') || (group === 'signature' ? !src.includes('print-retail') : !src.includes('solid-retail'));
                    }
                    if (entry.color)
                        return colors.has(entry.color);
                    if (entry.colors?.length)
                        return entry.colors.every((color) => colors.has(color));
                    return index === 0;
                }).sort((a, b) => Number(typeof b !== 'string' && Boolean(b.color)) - Number(typeof a !== 'string' && Boolean(a.color)));
                const name = `${brand.name} Men’s Trunks · ${title}`;
                const target = index === 0 ? parent : Number(run(db, `INSERT INTO products
          (category_id, slug, name, description, product_type, active, featured, fabric, care, size_guide, images)
          SELECT category_id, ?, ?, description, product_type, active, 0, fabric, care, size_guide, ?
          FROM products WHERE id = ?`, `${row.slug}-${group}`, name, JSON.stringify(photos), parent).lastInsertRowid);
                if (target === parent) {
                    run(db, 'UPDATE products SET name = ?, images = ? WHERE id = ?', name, JSON.stringify(photos), parent);
                }
                else {
                    run(db, 'INSERT INTO product_collections SELECT ?, collection_id FROM product_collections WHERE product_id = ?', target, parent);
                    run(db, 'INSERT INTO discount_products SELECT discount_id, ? FROM discount_products WHERE product_id = ?', target, parent);
                    for (const variant of variants)
                        run(db, 'UPDATE variants SET product_id = ? WHERE id = ?', target, variant.id);
                    for (const origin of origins)
                        run(db, 'UPDATE catalog_group_members SET target_product_id = ? WHERE source_product_id = ?', target, origin);
                    for (const color of colors) {
                        run(db, 'INSERT OR IGNORE INTO product_swatches SELECT ?, color, swatch_body, swatch_band FROM product_swatches WHERE product_id = ? AND color = ?', target, parent, color);
                    }
                }
                count += 1;
            }
            audit(db, { action: 'split_waistband_catalog', entity: 'product', entityId: parent });
        }
        return count;
    });
}
export function publishCatalogPreview(db, actorId) {
    return transaction(db, () => {
        const created = seedCatalogDrafts(db, actorId);
        const listings = all(db, `SELECT p.id, p.category_id FROM products p
      WHERE p.demo = 0
        AND EXISTS (SELECT 1 FROM audit_log a WHERE a.entity = 'product' AND a.entity_id = CAST(p.id AS TEXT) AND a.action = ?)
        AND NOT EXISTS (SELECT 1 FROM audit_log a WHERE a.entity = 'product' AND a.entity_id = CAST(p.id AS TEXT) AND a.action = ?)
        AND NOT EXISTS (SELECT 1 FROM catalog_group_members m WHERE m.source_product_id = p.id OR m.target_product_id = p.id)
        AND NOT EXISTS (SELECT 1 FROM variants v WHERE v.product_id = p.id AND v.active = 1)`, importAction, catalogPreviewAction);
        for (const listing of listings) {
            run(db, 'UPDATE categories SET active = 1 WHERE id = ? AND active = 0', listing.category_id);
            run(db, `UPDATE collections SET active = 1 WHERE active = 0
        AND id IN (SELECT collection_id FROM product_collections WHERE product_id = ?)
        AND EXISTS (SELECT 1 FROM audit_log a WHERE a.entity = 'collection' AND a.entity_id = CAST(collections.id AS TEXT) AND a.action = ?)`, listing.id, importAction);
            run(db, 'UPDATE products SET active = 1 WHERE id = ? AND active = 0', listing.id);
            audit(db, { actorId, action: catalogPreviewAction, entity: 'product', entityId: listing.id });
        }
        return { created, published: listings.length };
    });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const config = getConfig();
    const publish = process.argv.includes('--publish-preview');
    const publishGrouped = process.argv.includes('--publish-grouped');
    if (config.environment === 'production') {
        if (!publish && !publishGrouped)
            throw new Error('Use the Products dashboard to import private drafts in production.');
        if (!process.env.DATABASE_PATH || !statSync(config.databasePath, { throwIfNoEntry: false })?.isFile()) {
            throw new Error('Set DATABASE_PATH to the existing Comfort Skin database before publishing the catalog.');
        }
    }
    const db = openDatabase(config.databasePath);
    try {
        migrate(db);
        if (publishGrouped) {
            const gallery = existsSync('catalog-media.json') ? JSON.parse(readFileSync('catalog-media.json', 'utf8')) : {};
            const result = groupCatalogTrunks(db, gallery);
            const designs = splitCatalogByWaistband(db);
            if (designs)
                console.log(`Prepared ${designs} listings by waistband design.`);
            console.log(`Grouped ${result.grouped} colourways, published ${result.published} trunk designs, and allocated ${result.allocated} colour and pack combinations across S–XXL.`);
        }
        else if (publish) {
            const { created, published } = publishCatalogPreview(db);
            console.log(`Imported ${created} trunk listings. Published ${published} new catalog previews.`);
        }
        else {
            const created = seedCatalogDrafts(db);
            console.log(`Created ${created} inactive trunk listings for staff review.`);
        }
    }
    finally {
        db.close();
    }
}
