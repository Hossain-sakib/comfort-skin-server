/* global AbortSignal, fetch */
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/app.ts';
import { hashPassword } from '../src/auth/auth.ts';
import { createBackofficeRouter } from '../src/backoffice/backoffice.ts';
import { createPromotionRouter, resolveDiscount } from '../src/backoffice/promotions.ts';
import { findGroupedSlug, findPublicProduct } from '../src/catalog/catalog.ts';
import { getConfig } from '../src/config.ts';
import { migrate, openDatabase } from '../src/db.ts';
import { groupCatalogTrunks, publishCatalogPreview, seedCatalogDrafts, unassignedCatalogSize } from '../src/seed-catalog-drafts.ts';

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
    const newVariants = db.prepare(`SELECT v.product_id, v.pack_size, v.price, v.size, v.active,
      s.on_hand, s.reserved FROM variants v JOIN stock s ON s.variant_id = v.id ORDER BY v.product_id, v.pack_size`).all();
    assert.equal(newVariants.length, 52);
    for (let index = 0; index < newVariants.length; index += 2) {
      const [single, box] = newVariants.slice(index, index + 2);
      assert.equal(single.product_id, box.product_id);
      assert.deepEqual([single.pack_size, single.price, single.on_hand], [1, 10_000, 5_002]);
      assert.deepEqual([box.pack_size, box.price, box.on_hand], [3, 30_000, 1_666]);
      assert.equal(single.pack_size * single.on_hand + box.pack_size * box.on_hand, 10_000);
      for (const variant of [single, box]) {
        assert.equal(variant.size, unassignedCatalogSize);
        assert.equal(variant.active, 0);
        assert.equal(variant.reserved, 0);
      }
    }
    assert.equal(db.prepare("SELECT COUNT(*) AS total FROM stock_movements WHERE reason = 'catalog_opening_stock'").get().total, 52);

    const product = db.prepare("SELECT id FROM products WHERE slug = 'jockey-trunks-navy-tonal'").get();
    db.prepare('UPDATE products SET slug = ?, name = ? WHERE id = ?').run('reviewed-draft-slug', 'Staff-edited title', product.id);
    db.prepare("UPDATE collections SET slug = 'staff-jockey', name = 'Staff Jockey' WHERE slug = 'brand-jockey'").run();
    assert.equal(seedCatalogDrafts(db), 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM products').get().total, 26);
    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM stock_movements').get().total, 52);
    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM collections').get().total, 3);
    assert.equal(db.prepare("SELECT name FROM products WHERE slug = 'reviewed-draft-slug'").get().name, 'Staff-edited title');
    assert.equal(db.prepare("SELECT name FROM collections WHERE slug = 'staff-jockey'").get().name, 'Staff Jockey');
  } finally {
    db.close();
  }
});

test('staff can prepare production catalog drafts and photos with separate promotion permissions', async () => {
  const db = openDatabase(':memory:');
  const uploadDir = await mkdtemp(join(tmpdir(), 'cs-catalog-'));
  let server;
  try {
    migrate(db);
    const password = randomUUID();
    const passwordHash = hashPassword(password);
    const insertStaff = db.prepare('INSERT INTO users (name, email, role, password_hash) VALUES (?, ?, ?, ?)');
    const inventoryId = Number(insertStaff.run('Inventory', 'inventory@example.test', 'inventory', passwordHash).lastInsertRowid);
    insertStaff.run('Marketing', 'marketing@example.test', 'marketing', passwordHash);
    const config = getConfig({ NODE_ENV: 'production' });
    server = createApp(db, config, [createBackofficeRouter(db), createPromotionRouter(db, uploadDir)], {}).listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = `http://127.0.0.1:${server.address().port}`;
    const request = (path, options) => fetch(origin + '/api' + path, { ...options, signal: AbortSignal.timeout(8_000) });
    async function signIn(role) {
      const response = await request('/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: `${role}@example.test`, password }) });
      assert.equal(response.status, 200);
      await response.json();
      return response.headers.getSetCookie()[0].split(';', 1)[0];
    }

    const importPath = '/admin/products/import-photographed-drafts';
    const inventoryHeaders = { Cookie: await signIn('inventory'), 'Content-Type': 'application/json' };
    const marketingHeaders = { Cookie: await signIn('marketing') };
    assert.equal((await request(importPath, { method: 'POST' })).status, 401);
    assert.equal((await request(importPath, { method: 'POST', headers: marketingHeaders })).status, 403);
    assert.deepEqual(await (await request(importPath, { method: 'POST', headers: inventoryHeaders })).json(), { created: 26 });
    assert.deepEqual(await (await request(importPath, { method: 'POST', headers: inventoryHeaders })).json(), { created: 0 });
    assert.equal(db.prepare("SELECT COUNT(*) AS total FROM stock_movements WHERE actor_id = ? AND reason = 'catalog_opening_stock'").get(inventoryId).total, 52);
    assert.deepEqual(await (await request('/products')).json(), []);

    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jqlsAAAAASUVORK5CYII=', 'base64');
    const upload = await request('/admin/media', { method: 'POST', headers: { ...inventoryHeaders, 'Content-Type': 'image/png', 'X-Filename': 'test-photo.png' }, body: png });
    assert.equal(upload.status, 201);
    const asset = await upload.json();
    assert.equal((await (await request('/admin/media', { headers: inventoryHeaders })).json())[0].id, asset.id);
    assert.equal((await request('/admin/banners', { headers: inventoryHeaders })).status, 403);
    assert.equal((await request('/admin/discounts', { headers: inventoryHeaders })).status, 403);

    const product = db.prepare("SELECT id, category_id, slug FROM products WHERE slug = 'jockey-trunks-navy-tonal'").get();
    const draftResponse = await request('/admin/products', { method: 'POST', headers: inventoryHeaders,
      body: JSON.stringify({ name: 'New product', slug: 'new-product', categoryId: product.category_id }) });
    assert.equal(draftResponse.status, 201);
    const newDraft = await draftResponse.json();
    assert.equal(newDraft.active, false);
    assert.equal(newDraft.demo, false);

    db.prepare('UPDATE categories SET active = 1 WHERE id = ?').run(product.category_id);
    const productPath = `/admin/products/${product.id}`;
    assert.equal((await request(productPath, { method: 'PATCH', headers: inventoryHeaders,
      body: JSON.stringify({ active: true, images: [{ src: asset.src, alt: 'Trunk photo' }] }) })).status, 200);
    assert.equal((await request(`/products/${product.slug}`)).status, 404);

    const variant = db.prepare('SELECT id FROM variants WHERE product_id = ? AND pack_size = 1').get(product.id);
    const variantPath = `/admin/variants/${variant.id}`;
    assert.equal((await request(variantPath, { method: 'PATCH', headers: inventoryHeaders, body: JSON.stringify({ active: true }) })).status, 409);
    assert.equal((await request(variantPath, { method: 'PATCH', headers: inventoryHeaders, body: JSON.stringify({ size: 'M', active: true }) })).status, 200);
    const productResponse = await request(`/products/${product.slug}`);
    assert.equal(productResponse.status, 200);
    assert.equal((await productResponse.json()).variants.length, 1);
    db.prepare('UPDATE products SET demo = 1 WHERE id = ?').run(product.id);
    assert.equal((await request(`/products/${product.slug}`)).status, 404);
    assert.deepEqual(await (await request('/products')).json(), []);

    const publishPath = '/admin/products/publish-catalog-preview';
    assert.equal((await request(publishPath, { method: 'POST' })).status, 401);
    assert.equal((await request(publishPath, { method: 'POST', headers: marketingHeaders })).status, 403);
    assert.deepEqual(await (await request(publishPath, { method: 'POST', headers: inventoryHeaders })).json(), { created: 0, published: 25 });
    const preparedListings = await (await request('/admin/products', { headers: inventoryHeaders })).json();
    assert.equal(preparedListings.filter(product => product.storefrontStatus === 'Preview').length, 25);
    const previews = await (await request('/products')).json();
    assert.equal(previews.length, 25);
    assert.deepEqual(await (await request('/collections')).json().then(groups => groups.map(group => group.name)), ['Calvin Klein', 'Jockey', 'Tommy Hilfiger']);
    for (const preview of previews) {
      assert.equal(preview.preview, true);
      assert.deepEqual(preview.variants, []);
      assert.deepEqual(preview.packOptions, [{ pack: 1, price: 10_000 }, { pack: 3, price: 30_000 }]);
    }
    const archived = previews[0];
    const inactive = db.prepare('SELECT id FROM variants WHERE product_id = ?').get(archived.id);
    const quote = await request('/checkout/quote', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ variantId: inactive.id, quantity: 1 }] }) });
    assert.equal(quote.status, 409);
    db.prepare('UPDATE products SET active = 0 WHERE id = ?').run(archived.id);
    assert.deepEqual(publishCatalogPreview(db), { created: 0, published: 0 });
    assert.equal((await request(`/products/${archived.slug}`)).status, 404);
  } finally {
    if (server) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    db.close();
    await rm(uploadDir, { force: true, recursive: true });
  }
});

test('groups colour previews into three products while preserving stock, galleries, and scoped coupons', () => {
  const db = openDatabase(':memory:');
  try {
    migrate(db);
    assert.deepEqual(publishCatalogPreview(db), { created: 26, published: 26 });
    const source = db.prepare("SELECT id FROM products WHERE slug = 'jockey-trunks-navy-tonal'").get();
    const variant = db.prepare('SELECT id FROM variants WHERE product_id = ? AND pack_size = 1').get(source.id);
    const photo = { src: '/catalog/navy.webp', alt: 'Navy trunk', kind: 'product' };
    const box = { src: '/catalog/navy-box.webp', alt: 'Retail box', kind: 'packaging' };
    const media = { 'jockey-trunks': [photo, box] };
    assert.deepEqual(groupCatalogTrunks(db, media), { created: 3, grouped: 26, published: 3, allocated: 52 });
    assert.deepEqual(groupCatalogTrunks(db, media), { created: 0, grouped: 0, published: 0, allocated: 0 });
    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM products WHERE active = 1').get().total, 3);
    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM variants WHERE active = 1').get().total, 260);
    const physicalStock = db.prepare(`SELECT c.source_product_id, SUM(v.pack_size * s.on_hand) AS pieces
      FROM variant_catalog_sources c JOIN variants v ON v.id = c.variant_id JOIN stock s ON s.variant_id = v.id
      GROUP BY c.source_product_id`).all();
    assert.equal(physicalStock.length, 26);
    assert.ok(physicalStock.every(row => row.pieces === 10_000));
    assert.deepEqual({ ...findGroupedSlug(db, 'jockey-trunks-navy-tonal') }, { slug: 'jockey-trunks', appearance: 'Navy with Tonal Waistband' });

    const jockey = findPublicProduct(db, 'jockey-trunks', false);
    assert.equal(jockey.variants.length, 110);
    assert.deepEqual(jockey.images.map(({ url, kind }) => [url, kind]), [[photo.src, 'product'], [box.src, 'packaging']]);
    const navy = jockey.variants.filter(entry => entry.color === 'Navy with Tonal Waistband');
    assert.deepEqual(new Set(navy.map(entry => entry.size)), new Set(['S', 'M', 'L', 'XL', 'XXL']));
    assert.equal(navy.find(entry => entry.id === variant.id).size, 'S');

    const discount = Number(db.prepare("INSERT INTO discounts (code, kind, value) VALUES ('NAVY', 'percent', 10)").run().lastInsertRowid);
    db.prepare('INSERT INTO discount_products (discount_id, product_id) VALUES (?, ?)').run(discount, source.id);
    const scoped = navy.find(entry => entry.size === 'XL' && entry.pack === 1);
    const unrelated = jockey.variants.find(entry => entry.color !== scoped.color && entry.pack === 1);
    assert.deepEqual(resolveDiscount(db, 'NAVY', [scoped, unrelated].map(entry => ({
      productId: jockey.id, variantId: entry.id, quantity: 1, unitPrice: entry.price,
    }))), { id: discount, amount: 1_000 });

    db.prepare('UPDATE products SET images = ? WHERE id = ?').run('[]', jockey.id);
    groupCatalogTrunks(db, media);
    assert.deepEqual(findPublicProduct(db, 'jockey-trunks', false).images, []);
  } finally {
    db.close();
  }
});
