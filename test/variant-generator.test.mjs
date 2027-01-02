import assert from 'node:assert/strict';
import test from 'node:test';
import { generatePhotoVariants, generateVariants, generationInput, photoVariantInput } from '../src/backoffice/variant-generator.ts';
import { migrate, openDatabase } from '../src/db.ts';

test('generates selected variant combinations, preserving prices and stock on retry', () => {
  const db = openDatabase(':memory:');
  try {
    migrate(db);
    const actor = Number(db.prepare("INSERT INTO users (email,name,password_hash,role) VALUES ('test@example.test','Test','fixture','admin')").run().lastInsertRowid);
    const category = Number(db.prepare("INSERT INTO categories (name,slug) VALUES ('Trunks','trunks')").run().lastInsertRowid);
    const product = Number(db.prepare("INSERT INTO products (category_id,name,slug) VALUES (?,'Sample','sample')").run(category).lastInsertRowid);
    const location = Number(db.prepare("INSERT INTO locations (name,code) VALUES ('Main','MAIN')").run().lastInsertRowid);
    const input = generationInput.parse({ colours: ['Navy', 'Black'], sizes: ['M','One size'],
      openingStock: [{ colour: 'Navy', size: 'M', quantity: 9 }],
      packs: [{ packSize: 1, price: 10000, quantity: 5 }, { packSize: 3, price: 30000, quantity: 2 }], locationId: location });

    assert.deepEqual(generateVariants(db, product, actor, input), { created: 8, skipped: 0 });
    assert.deepEqual(generateVariants(db, product, actor, { ...input, packs: [{ packSize: 1, price: 12000, quantity: 9 }] }), { created: 0, skipped: 4 });
    assert.deepEqual(db.prepare('SELECT v.pack_size AS packSize, v.price AS price, COUNT(*) AS count, SUM(s.on_hand) AS stock FROM variants v JOIN stock s ON s.variant_id = v.id GROUP BY v.pack_size ORDER BY v.pack_size').all().map(row => ({ ...row })), [
      { packSize: 1, price: 10000, count: 4, stock: 24 },
      { packSize: 3, price: 30000, count: 4, stock: 8 },
    ]);
    assert.equal(db.prepare("SELECT s.on_hand FROM stock s JOIN variants v ON v.id = s.variant_id WHERE v.color = 'Navy' AND v.size = 'M' AND v.pack_size = 1").get().on_hand, 9);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM stock_movements').get().count, 8);
  } finally {
    db.close();
  }
});


test('photo groups generate only the selected sizes and preserve opening stock on repeat', () => {
  const db = openDatabase(':memory:');
  try {
    migrate(db);
    const actor = Number(db.prepare("INSERT INTO users (email,name,password_hash,role) VALUES ('photo@example.test','Test','fixture','admin')").run().lastInsertRowid);
    const category = Number(db.prepare("INSERT INTO categories (name,slug) VALUES ('Accessories','accessories')").run().lastInsertRowid);
    const product = Number(db.prepare("INSERT INTO products (category_id,name,slug) VALUES (?,'Sample','sample')").run(category).lastInsertRowid);
    const location = Number(db.prepare("INSERT INTO locations (name,code) VALUES ('Main','MAIN')").run().lastInsertRowid);
    const input = photoVariantInput.parse({ locationId: location, groups: [
      { colour: 'Black', swatch: '#111111', photos: ['/catalog/black.webp', '/catalog/black-side.webp'], price: 65000,
        sizes: [{ size: 'M', quantity: 7 }, { size: 'L', quantity: 0 }] },
      { colour: 'Sand', swatch: '#BBAA88', photos: ['/catalog/sand.webp'], price: 70000,
        sizes: [{ size: 'One size', quantity: 2 }] },
    ] });
    generatePhotoVariants(db, product, actor, input);
    generatePhotoVariants(db, product, actor, input);
    const variants = db.prepare(`SELECT v.color, v.size, v.price, COALESCE(s.on_hand, 0) AS quantity
      FROM variants v LEFT JOIN stock s ON s.variant_id = v.id WHERE v.product_id = ? ORDER BY v.id`).all(product);
    assert.deepEqual(variants.map(row => Object.values(row)), [
      ['Black', 'M', 65000, 7], ['Black', 'L', 65000, 0], ['Sand', 'One size', 70000, 2],
    ]);
    const images = JSON.parse(db.prepare('SELECT images FROM products WHERE id = ?').get(product).images);
    assert.deepEqual(images.map(image => [image.color, image.src]), [
      ['Black', '/catalog/black.webp'], ['Black', '/catalog/black-side.webp'], ['Sand', '/catalog/sand.webp'],
    ]);
    assert.equal(photoVariantInput.safeParse({ groups: [input.groups[0], { ...input.groups[0], colour: 'black' }] }).success, false);
  } finally {
    db.close();
  }
});
