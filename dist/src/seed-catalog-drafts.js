import { statSync } from 'node:fs';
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
export function publishCatalogPreview(db, actorId) {
    return transaction(db, () => {
        const created = seedCatalogDrafts(db, actorId);
        const listings = all(db, `SELECT p.id, p.category_id FROM products p
      WHERE p.demo = 0
        AND EXISTS (SELECT 1 FROM audit_log a WHERE a.entity = 'product' AND a.entity_id = CAST(p.id AS TEXT) AND a.action = ?)
        AND NOT EXISTS (SELECT 1 FROM audit_log a WHERE a.entity = 'product' AND a.entity_id = CAST(p.id AS TEXT) AND a.action = ?)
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
    if (config.environment === 'production') {
        if (!publish)
            throw new Error('Use the Products dashboard to import private drafts in production.');
        if (!process.env.DATABASE_PATH || !statSync(config.databasePath, { throwIfNoEntry: false })?.isFile()) {
            throw new Error('Set DATABASE_PATH to the existing Comfort Skin database before publishing the catalog preview.');
        }
    }
    const db = openDatabase(config.databasePath);
    try {
        migrate(db);
        if (publish) {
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
