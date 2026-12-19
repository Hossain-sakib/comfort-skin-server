import assert from 'node:assert/strict';
import test from 'node:test';
import { generateVariants, generationInput } from '../src/backoffice/variant-generator.ts';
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
