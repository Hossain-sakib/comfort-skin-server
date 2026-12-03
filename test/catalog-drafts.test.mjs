import assert from 'node:assert/strict';
import { test } from 'node:test';
import { migrate, openDatabase } from '../src/db.ts';
import { seedCatalogDrafts } from '../src/seed-catalog-drafts.ts';

test('photographed catalog drafts stay private and preserve staff edits on repeat import', () => {
  const db = openDatabase(':memory:');
  try {
    migrate(db);
    assert.equal(seedCatalogDrafts(db), 26);

    const category = db.prepare('SELECT * FROM categories').get();
    assert.equal(category.name, 'Men’s Trunks');
    assert.equal(category.active, 0);
    const collections = db.prepare(`SELECT c.name, c.active, COUNT(pc.product_id) AS products
      FROM collections c JOIN product_collections pc ON pc.collection_id = c.id
      GROUP BY c.id ORDER BY c.name`).all();
    assert.deepEqual(collections.map(row => [row.name, row.active, row.products]), [
      ['Calvin Klein', 0, 9], ['Jockey', 0, 11], ['Tommy Hilfiger', 0, 6],
    ]);
    assert.equal(db.prepare(`SELECT COUNT(*) AS total FROM products
      WHERE active = 0 AND demo = 0 AND product_type = 'trunk' AND images = '[]'
      AND category_id = ?`).get(category.id).total, 26);
    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM variants').get().total, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM stock').get().total, 0);

    const product = db.prepare("SELECT id FROM products WHERE slug = 'jockey-trunks-navy-tonal'").get();
    db.prepare('UPDATE products SET slug = ?, name = ? WHERE id = ?').run('reviewed-draft-slug', 'Staff-edited title', product.id);
    db.prepare("UPDATE collections SET slug = 'staff-jockey', name = 'Staff Jockey' WHERE slug = 'brand-jockey'").run();
    assert.equal(seedCatalogDrafts(db), 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM products').get().total, 26);
    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM collections').get().total, 3);
    assert.equal(db.prepare("SELECT name FROM products WHERE slug = 'reviewed-draft-slug'").get().name, 'Staff-edited title');
    assert.equal(db.prepare("SELECT name FROM collections WHERE slug = 'staff-jockey'").get().name, 'Staff Jockey');
  } finally {
    db.close();
  }
});
