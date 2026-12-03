import { pathToFileURL } from 'node:url';
import type { DatabaseSync } from 'node:sqlite';
import { hashPassword } from './auth.ts';
import { getConfig } from './config.ts';
import { migrate, one, openDatabase, run, transaction } from './db.ts';
import { changeStock } from './stock.ts';
import type { Role } from './types.ts';

const styles = [
  {
    slug: 'essential-trunk', prefix: 'CS-ET', name: 'Essential Trunk',
    type: 'trunk', media: 'essential', cut: 'short leg', price: 59000, pack: 149000, featured: 1,
    description: 'A short-leg trunk with a smooth waistband and flat seams. Designed as an everyday first layer.',
  },
  {
    slug: 'everyday-boxer-brief', prefix: 'CS-EB', name: 'Everyday Boxer Brief',
    type: 'boxer-brief', media: 'everyday', cut: 'longer leg', price: 69000, pack: 169000, featured: 1,
    description: 'A longer-leg boxer brief with a soft branded waistband and a contoured front. An easy fit under everyday clothes.',
  },
] as const;
const sizes = ['S', 'M', 'L', 'XL'];
const users: [string, string, Role][] = [
  ['admin', 'Store Administrator', 'admin'],
  ['inventory', 'Inventory Staff', 'inventory'],
  ['orders', 'Order Staff', 'orders'],
  ['finance', 'Finance Staff', 'finance'],
  ['marketing', 'Marketing Staff', 'marketing'],
  ['customer', 'Demo Customer', 'customer'],
  ['buyer', 'Demo Wholesale Buyer', 'customer'],
  ['pending', 'Pending Wholesale Buyer', 'customer'],
];

function requiredId(db: DatabaseSync, sql: string, parameter: string) {
  const row = one<{ id: number }>(db, sql, parameter);
  if (!row) throw new Error(`Demo seed record missing for ${parameter}`);
  return row.id;
}

export function seedDemo(db: DatabaseSync, password: string) {
  if (password.length < 12 || password.length > 128) throw new Error('Set DEMO_PASSWORD to a password between 12 and 128 characters.');
  const hash = hashPassword(password);
  transaction(db, () => {
    for (const [login, name, role] of users) {
      run(db, 'INSERT OR IGNORE INTO users (email, name, role, password_hash) VALUES (?, ?, ?, ?)',
        `${login}@comfort-skin.demo`, name, role, hash);
    }
    run(db, "INSERT OR IGNORE INTO categories (slug, name, description) VALUES ('mens-underwear', 'Men’s Underwear', 'Trunks and boxer briefs in essential cuts.')");
    run(db, "INSERT OR IGNORE INTO collections (slug, name, description) VALUES ('everyday-essentials', 'Everyday Essentials', 'Everyday first layers in two fits.')");
    run(db, "INSERT OR IGNORE INTO locations (code, name) VALUES ('DHAKA', 'Dhaka warehouse')");
    const categoryId = requiredId(db, 'SELECT id FROM categories WHERE slug = ?', 'mens-underwear');
    const collectionId = requiredId(db, 'SELECT id FROM collections WHERE slug = ?', 'everyday-essentials');
    const locationId = requiredId(db, 'SELECT id FROM locations WHERE code = ?', 'DHAKA');
    for (const style of styles) {
      const images = ['front', 'back', 'detail', 'model'].map((angle) => ({
        src: `/media/${style.media}-${angle}.webp`,
        alt: angle === 'detail' ? `Waistband and stitch detail on the black ${style.name}`
          : angle === 'model' ? `Adult model wearing the black ${style.name}` : `Black ${style.name}, ${angle} view`,
      }));
      run(db, `INSERT OR IGNORE INTO products
        (category_id, slug, name, description, product_type, fabric, care, size_guide, images, featured, demo)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      categoryId, style.slug, style.name, style.description, style.type, 'Stretch cotton jersey (demo specification)',
      'Machine wash cold with similar colours. Line dry.', 'Measure around your natural waist and compare it with the size guide.',
      JSON.stringify(images), style.featured);
      const productId = requiredId(db, 'SELECT id FROM products WHERE slug = ?', style.slug);
      run(db, 'INSERT OR IGNORE INTO product_collections (product_id, collection_id) VALUES (?, ?)', productId, collectionId);
      for (const size of sizes) {
        for (const packSize of [1, 3]) {
          const sku = `${style.prefix}-BLK-${size}-${packSize}`;
          run(db, 'INSERT OR IGNORE INTO variants (product_id, sku, color, size, pack_size, price) VALUES (?, ?, ?, ?, ?, ?)',
            productId, sku, 'Black', size, packSize, packSize === 1 ? style.price : style.pack);
          const variantId = requiredId(db, 'SELECT id FROM variants WHERE sku = ?', sku);
          if (!one(db, 'SELECT 1 FROM stock WHERE variant_id = ? AND location_id = ?', variantId, locationId)) {
            changeStock(db, { variantId, locationId, onHandDelta: packSize === 1 ? 24 : 12, reservedDelta: 0, reason: 'demo_seed_received' });
          }
        }
      }
    }
    if (!one(db, 'SELECT 1 FROM banners LIMIT 1')) {
      const demoBanners = [
        ['hero', null, 'Everyday starts here.', 'Underwear designed for the daily rotation.', 'Shop underwear', '/shop', 'hero', 'Two adult models in monochrome studio lighting', 'published', 10],
        ['hero', null, 'Meet Comfort Skin.', 'Find your everyday first layer.', 'View the collection', '/shop', 'launch', 'Monochrome underwear launch campaign', 'draft', 20],
        ['collection', collectionId, 'Made for the weekly rotation.', 'Choose a single pair or a three-pack.', 'Shop multipacks', '/shop', 'multipack', 'Folded Comfort Skin multipack garments', 'published', 10],
        ['wholesale', null, 'Stock Comfort Skin.', 'Apply for trade pricing and bulk ordering.', 'Apply for wholesale', '/wholesale/apply', 'wholesale', 'Monochrome wholesale campaign for Comfort Skin', 'published', 10],
      ] as const;
      for (const [placement, collection, headline, body, cta, destination, media, alt, status, priority] of demoBanners) {
        run(db, `INSERT INTO banners (placement,collection_id,headline,body,cta,destination,desktop_image,mobile_image,alt,status,priority)
          VALUES (?,?,?,?,?,?,?,?,?,?,?)`, placement, collection, headline, body, cta, destination, `/media/${media}.webp`, `/media/${media}-mobile.webp`, alt, status, priority);
      }
    }
    run(db, "INSERT OR IGNORE INTO discounts (code,kind,value,redemption_limit) VALUES ('DEMO10','percent',10,100)");
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = getConfig();
  if (config.environment === 'production') throw new Error('The demo seed is for a local or private demo database.');
  const db = openDatabase(config.databasePath);
  try {
    migrate(db);
    seedDemo(db, process.env.DEMO_PASSWORD ?? '');
    console.log('Demo products, stock and accounts seeded.');
  } finally {
    db.close();
  }
}
