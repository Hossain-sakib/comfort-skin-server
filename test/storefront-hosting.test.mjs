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

const index = '<!doctype html><title>Comfort Skin test storefront</title><main id="root"></main>';
const script = 'export const fixture = true;';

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
