import console from "node:console";
import process from "node:process";
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';

const [database, manifestPath, storefront, mode = '--preview'] = process.argv.slice(2);
if (!database || !existsSync(database) || !manifestPath || !storefront || !['--preview', '--apply'].includes(mode)) {
  console.error('Usage: node upload-boxer.mjs DATABASE CATALOG_MANIFEST STOREFRONT [--preview|--apply]');
  process.exit(1);
}

const brands = [['jockey', 'Jockey'], ['tommy-hilfiger', 'Tommy Hilfiger'], ['calvin-klein', 'Calvin Klein']];
const sizes = ['M', 'L', 'XL', 'XXL'];
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const photos = brands.flatMap(([slug, brand]) => {
  const entries = manifest[slug + '-trunks'];
  if (!Array.isArray(entries) || !entries.length) throw new Error(`Missing ${brand} photos in the catalog manifest.`);
  return entries.map(entry => {
    const { src } = entry;
    if (!/^\/catalog\/[\w-]+\.webp$/.test(src) || !existsSync(resolve(storefront, src.slice(1)))) {
      throw new Error(`Catalog photo missing in the installed storefront: ${src}`);
    }
    const prefix = colour => `${brand} · ${colour}`;
    const { color, colors, ...rest } = entry;
    return { ...rest, brand, ...(color && { color: prefix(color) }), ...(colors && { colors: colors.map(prefix) }) };
  });
});

const colourways = [...new Map(photos.filter(photo => photo.kind === 'product')
  .flatMap(photo => [photo.color, ...(photo.colors ?? [])].filter(Boolean).map(colour => [colour, photo.brand]))).entries()];

process.umask(0o077);
const filename = resolve(database);
const db = new DatabaseSync(filename, { readOnly: mode !== '--apply' });
db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000');

try {
  const fields = new Set(db.prepare('PRAGMA table_info(variants)').all().map(column => column.name));
  if (!fields.has('brand')) throw new Error('Deploy and restart the current Comfort Skin server before uploading this catalog.');
  const hasRemoval = fields.has('removed');
  const existing = db.prepare("SELECT id, demo FROM products WHERE slug = 'boxer'").get();
  if (existing?.demo) throw new Error('The Boxer URL belongs to a demo product. Check that this is the production database.');
  console.log(`Boxer: ${existing ? 'reuse the existing product' : 'create a new product'} with ${colourways.length} colours across ${brands.length} brands.`);
  console.log(`Sizes: ${sizes.join(', ')}. Price: ৳499 per three-piece box. New SKUs start at zero stock.`);

  if (mode === '--apply') {
    const backupPath = `${filename}.before-boxer-upload-${Date.now()}.bak`;
    await backup(db, backupPath);
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare("INSERT INTO categories (slug, name, active) VALUES ('mens-trunks', 'Men’s Trunks', 1) ON CONFLICT(slug) DO UPDATE SET active = 1").run();
      const { id: categoryId } = db.prepare("SELECT id FROM categories WHERE slug = 'mens-trunks'").get();
      db.prepare(`INSERT INTO products (category_id, slug, name, description, product_type, active, featured)
        VALUES (?, 'boxer', 'Boxer', 'এক বক্সে তিনটি বক্সার। পছন্দের ব্র্যান্ড, রং ও সাইজ বেছে নিন।', 'boxer', 1, 1)
        ON CONFLICT(slug) DO NOTHING`).run(categoryId);
      const product = db.prepare("SELECT id, category_id, images, demo FROM products WHERE slug = 'boxer'").get();
      if (product.demo) throw new Error('The Boxer URL belongs to a demo product.');
      db.prepare('UPDATE categories SET active = 1 WHERE id = ?').run(product.category_id);
      const gallery = JSON.parse(product.images);
      const sources = new Set(gallery.map(photo => typeof photo === 'string' ? photo : (photo?.src ?? photo?.url)));
      for (const photo of photos) {
        if (!sources.has(photo.src)) {
          gallery.push(photo);
          sources.add(photo.src);
        }
      }
      db.prepare('UPDATE products SET active = 1, images = ? WHERE id = ?').run(JSON.stringify(gallery), product.id);

      for (const [slug, name] of brands) {
        const key = 'brand-' + slug;
        db.prepare('INSERT INTO collections (slug, name, active) VALUES (?, ?, 1) ON CONFLICT(slug) DO UPDATE SET active = 1').run(key, name);
        const { id } = db.prepare('SELECT id FROM collections WHERE slug = ?').get(key);
        db.prepare('INSERT OR IGNORE INTO product_collections (product_id, collection_id) VALUES (?, ?)').run(product.id, id);
      }

      const find = db.prepare(`SELECT id FROM variants
        WHERE product_id = ? AND color = ? COLLATE NOCASE AND size = ? COLLATE NOCASE AND pack_size = 3`);
      const insert = db.prepare(`INSERT INTO variants (product_id, sku, color, size, pack_size, price, active, brand)
        VALUES (?, ?, ?, ?, 3, 49900, 1, ?)`);
      const enable = db.prepare(`UPDATE variants SET active = 1, price = 49900, brand = ?${hasRemoval ? ', removed = 0' : ''} WHERE id = ?`);
      const skuExists = db.prepare('SELECT 1 FROM variants WHERE sku = ?');
      let serial = 1;
      let created = 0;
      for (const [colour, brand] of colourways) for (const size of sizes) {
        const variant = find.get(product.id, colour, size);
        if (variant) {
          enable.run(brand, variant.id);
        } else {
          let sku;
          do { sku = `CS-P${product.id}-BOX3-${serial++}`; } while (skuExists.get(sku));
          insert.run(product.id, sku, colour, size, brand);
          created++;
        }
      }

      db.prepare(`INSERT INTO audit_log (action, entity, entity_id, details) VALUES ('upload_boxer_catalog', 'product', ?, ?)`)
        .run(String(product.id), JSON.stringify({ created, colours: colourways.length, sizes }));
      db.exec('COMMIT');
      console.log(`Published Boxer. Created ${created} new SKUs and preserved all existing stock quantities. Backup: ${backupPath}`);
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  db.close();
}
