/* global fetch, AbortSignal */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createApp } from '../src/app.ts';
import { findGroupedSlug } from '../src/catalog/catalog.ts';
import { getConfig } from '../src/config.ts';
import { migrate, openDatabase } from '../src/db.ts';
import { groupCatalogTrunks, seedCatalogDrafts } from '../src/seed-catalog-drafts.ts';

test('existing branded box SKUs become one Boxer product and still quote per box', async () => {
  const db = openDatabase(':memory:');
  let server;
  try {
    migrate(db);
    db.exec(`ALTER TABLE variants DROP COLUMN brand;
      DELETE FROM schema_migrations WHERE name = '027-boxer-storefront.sql'`);
    seedCatalogDrafts(db);
    groupCatalogTrunks(db);
    const box = db.prepare(`SELECT v.id, s.location_id, s.on_hand FROM variants v
      JOIN products p ON p.id = v.product_id JOIN stock s ON s.variant_id = v.id
      WHERE p.slug = 'jockey-trunks' AND v.pack_size = 3 AND v.active = 1 AND s.on_hand > 2 LIMIT 1`).get();
    db.prepare('UPDATE stock SET reserved = 1 WHERE variant_id = ? AND location_id = ?').run(box.id, box.location_id);
    db.prepare("UPDATE products SET images = ? WHERE slug = 'jockey-trunks'").run(JSON.stringify([
      { src: '/catalog/jockey-navy-silver.webp', alt: 'Navy boxer', colors: ['Navy'] },
    ]));
    const old = db.prepare("SELECT id FROM products WHERE slug = 'jockey-trunks'").get();
    migrate(db);

    assert.equal(findGroupedSlug(db, 'jockey-trunks').slug, 'boxer');
    assert.equal(groupCatalogTrunks(db).grouped, 0);
    assert.equal(findGroupedSlug(db, 'jockey-trunks-navy-tonal').slug, 'boxer');
    assert.equal(db.prepare('SELECT product_id FROM catalog_variant_product_history WHERE variant_id = ? AND product_id = ?').get(box.id, old.id).product_id, old.id);
    const stock = db.prepare('SELECT on_hand, reserved FROM stock WHERE variant_id = ? AND location_id = ?').get(box.id, box.location_id);
    assert.deepEqual([stock.on_hand, stock.reserved], [box.on_hand, 1]);
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);

    server = createApp(db, getConfig({ NODE_ENV: 'test' })).listen(0, '127.0.0.1');
    await once(server, 'listening');
    const url = `http://127.0.0.1:${server.address().port}`;
    const products = await (await fetch(url + '/api/products', { signal: AbortSignal.timeout(5_000) })).json();
    assert.deepEqual(products.map(product => product.slug), ['boxer']);
    const [product] = products;
    const photo = product.images.find(image => image.url === '/catalog/jockey-navy-silver.webp');
    assert.deepEqual(photo.colors, ['Jockey · Navy']);
    assert.equal(photo.brand, 'Jockey');
    assert.deepEqual([...new Set(product.variants.map(variant => variant.brand))].sort(), ['Calvin Klein', 'Jockey', 'Tommy Hilfiger']);
    assert.ok(product.variants.every(variant => variant.pack === 3 && variant.price === 49_900));
    const response = await fetch(url + '/api/checkout/quote', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ variantId: box.id, quantity: 2 }] }),
      signal: AbortSignal.timeout(5_000),
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).subtotal, 99_800);
  } finally {
    if (server?.listening) await new Promise(resolve => server.close(resolve));
    db.close();
  }
});
