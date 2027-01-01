/* global AbortSignal, fetch */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp } from '../src/app.ts';
import { getConfig } from '../src/config.ts';
import { migrate, openDatabase } from '../src/db.ts';
import { publishCatalogPreview } from '../src/seed-catalog-drafts.ts';

const index = '<!doctype html><title>Comfort Skin test storefront</title><main id="root"></main>';
const script = 'export const fixture = true;';

test('production renders catalog metadata and a sitemap for published pages', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'comfort-skin-seo-'));
  const db = openDatabase(':memory:');
  let server;
  try {
    await writeFile(join(directory, 'index.html'), '<!doctype html><head><title>Store</title><meta name="description" content="Store"><!-- page-metadata --></head><div id="root"></div>');
    await mkdir(join(directory, 'assets'));
    await writeFile(join(directory, 'assets', 'index-AbCd0123.js'), script);
    await writeFile(join(directory, 'assets', 'config.js'), script);
    migrate(db);
    assert.equal(publishCatalogPreview(db).published, 26);
    const config = getConfig({ NODE_ENV: 'production', STOREFRONT_DIR: directory });
    server = createApp(db, config, [], {}).listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = `http://127.0.0.1:${server.address().port}`;
    const request = (path) => fetch(origin + path, { headers: { Accept: 'text/html' }, signal: AbortSignal.timeout(5_000) });
    const shopResponse = await request('/shop?pack=3');
    assert.match(shopResponse.headers.get('content-security-policy'), /frame-ancestors 'none'/);
    assert.match(shopResponse.headers.get('content-security-policy'), /media-src 'self' https:/);
    assert.equal(shopResponse.headers.get('strict-transport-security'), 'max-age=31536000');
    assert.equal(shopResponse.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(shopResponse.headers.get('cache-control'), 'no-cache');
    assert.equal((await request('/assets/index-AbCd0123.js')).headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.doesNotMatch((await request('/assets/config.js')).headers.get('cache-control'), /immutable/);
    const shop = await shopResponse.text();
    assert.match(shop, /<link rel="canonical" href="https:\/\/comfortskinbd.com\/shop">/);
    const slug = 'jockey-trunks-navy-tonal';
    const product = await (await request(`/products/${slug}`)).text();
    assert.match(product, /<title>Jockey Men’s Trunks – Navy with Tonal Waistband \| Comfort Skin<\/title>/);
    assert.match(product, /Navy fabric with a dark navy waistband/);
    const readGraph = (html) => JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)[1])['@graph'];
    const [preview, crumbs] = readGraph(product);
    assert.equal(preview['@type'], 'Product');
    assert.equal(preview.brand.name, 'Jockey');
    assert.ok(!Object.hasOwn(preview, 'offers'));
    assert.equal(crumbs.itemListElement.at(-1).item, `https://comfortskinbd.com/products/${slug}`);
    assert.equal(readGraph(await (await request('/')).text()).find(entry => entry['@type'] === 'WebSite').inLanguage, 'en-BD');

    const search = await (await request('/shop?q=navy')).text();
    assert.match(search, /name="robots" content="noindex,follow"/);
    assert.match(search, /<link rel="canonical" href="https:\/\/comfortskinbd.com\/shop">/);
    assert.equal((await request('/wholesale/apply')).status, 200);
    assert.equal((await request('/unknown-page')).status, 404);

    db.prepare(`UPDATE variants SET active=1, size='M', price=12900
      WHERE product_id=(SELECT id FROM products WHERE slug=?) AND pack_size=1`).run(slug);
    const [listedProduct] = readGraph(await (await request(`/products/${slug}`)).text());
    assert.equal(listedProduct.offers.priceCurrency, 'BDT');
    assert.equal(listedProduct.offers.price, '129.00');
    const products = await (await request('/api/products')).json();
    assert.equal(products.length, 26);
    const legacy = products.find(product => product.slug === slug);
    assert.ok(legacy.information.length > 0);
    const summary = (await (await request('/api/products?view=summary')).json()).find(product => product.slug === slug);
    assert.equal(Object.hasOwn(summary, 'information'), false);
    assert.deepEqual(summary, Object.fromEntries(Object.entries(legacy).filter(([key]) => key !== 'information')));
    db.prepare('UPDATE products SET information = ? WHERE slug = ?').run(JSON.stringify([
      { type: 'text', title: 'Specifications', text: 'Information managed in the dashboard.' },
    ]), slug);
    const updated = await (await request(`/products/${slug}`)).text();
    assert.match(updated, /name="description" content="Information managed in the dashboard\."/);
    assert.equal(readGraph(updated)[1].itemListElement[1].name, 'Shop');
    const sitemap = await (await request('/sitemap.xml')).text();
    assert.match(sitemap, /<urlset /);
    assert.match(sitemap, /\/collections\/brand-calvin-klein<\/loc>/);
    assert.ok(sitemap.includes(`/products/${slug}</loc>`));
    assert.doesNotMatch(sitemap, /\/admin|\/checkout/);
    assert.match(await (await request('/robots.txt')).text(), /Disallow: \/admin/);
    assert.match(await (await request('/admin')).text(), /noindex,follow/);
    assert.equal((await request('/products/missing')).status, 404);
  } finally {
    if (server?.listening) await new Promise(resolve => server.close(resolve));
    db.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('serves the compiled storefront while preserving asset and API routing', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'comfort-skin-storefront-'));
  const db = openDatabase(':memory:');
  let server;
  try {
    const assets = join(directory, 'assets');
    await mkdir(assets);
    await Promise.all([
      writeFile(join(directory, 'index.html'), index),
      writeFile(join(assets, 'store-123.js'), script),
    ]);
    migrate(db);
    const config = getConfig({ NODE_ENV: 'test', STOREFRONT_DIR: directory });
    server = createApp(db, config).listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = `http://127.0.0.1:${server.address().port}`;
    const request = (path, accept = 'text/html') => fetch(origin + path, {
      headers: { Accept: accept },
      signal: AbortSignal.timeout(5_000),
    });

    for (const path of ['/', '/admin', '/products/essential-trunk']) {
      const response = await request(path);
      assert.equal(response.status, 200, path);
      assert.match(response.headers.get('content-type'), /text\/html/);
      assert.equal(await response.text(), index);
    }

    const asset = await request('/assets/store-123.js', '*/*');
    assert.equal(asset.status, 200);
    assert.match(asset.headers.get('content-type'), /javascript/);
    assert.equal(await asset.text(), script);

    const health = await request('/api/health');
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { status: 'ok', currency: 'BDT' });

    for (const path of ['/assets/missing.js', '/api', '/api/', '/api/missing', '/api/missing/child']) {
      const response = await request(path);
      assert.equal(response.status, 404, path);
      assert.match(response.headers.get('content-type'), /application\/json/);
      assert.equal(typeof (await response.json()).error, 'string');
    }
  } finally {
    if (server?.listening) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    db.close();
    await rm(directory, { recursive: true, force: true });
  }
});
