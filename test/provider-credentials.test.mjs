/* global fetch */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, statSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/app.ts';
import { hashPassword } from '../src/auth/auth.ts';
import { getConfig } from '../src/config.ts';
import { migrate, openDatabase } from '../src/db.ts';

test('admins can save provider credentials on first use without configuring a key', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'comfort-skin-providers-'));
  const databasePath = join(directory, 'store.sqlite');
  const keyFile = databasePath + '.provider-key';
  const db = openDatabase(databasePath);
  let server;
  try {
    migrate(db);
    const password = 'Fixture-only-password';
    db.prepare("INSERT INTO users (email, name, role, password_hash) VALUES ('provider-admin@example.test', 'Admin', 'admin', ?)").run(hashPassword(password));
    const config = getConfig({ NODE_ENV: 'test', DATABASE_PATH: databasePath });
    server = createApp(db, config).listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = `http://127.0.0.1:${server.address().port}`;
    const login = await fetch(origin + '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'provider-admin@example.test', password }),
    });
    assert.equal(login.status, 200);
    const headers = { 'Content-Type': 'application/json', Cookie: login.headers.get('set-cookie').split(';')[0] };
    const path = origin + '/api/admin/provider-connections';
    const get = () => fetch(path, { headers });
    const save = value => fetch(path + '/pathao', {
      method: 'PUT', headers, body: JSON.stringify({ mode: 'sandbox', credentials: [{ name: 'client_secret', value }] }),
    });
    assert.equal((await fetch(path)).status, 401);
    assert.equal((await (await get()).json()).storageReady, true);
    assert.equal((await save('fixture-secret-first')).status, 200);
    assert.equal(statSync(keyFile).mode & 0o777, 0o600);
    const key = readFileSync(keyFile, 'utf8');
    const oldCiphertext = db.prepare("SELECT encrypted_credentials AS value FROM provider_connections WHERE provider = 'pathao'").get().value;
    assert.match(oldCiphertext, /^v1\./);
    assert.ok(!oldCiphertext.includes('fixture-secret-first'));
    assert.doesNotMatch(await (await get()).text(), /fixture-secret-first/);
    assert.equal((await save('fixture-secret-updated')).status, 200);
    assert.equal(readFileSync(keyFile, 'utf8'), key);
    unlinkSync(keyFile);
    assert.equal((await (await get()).json()).storageReady, false);
    assert.equal((await save('fixture-secret-rejected')).status, 409);
  } finally {
    if (server?.listening) await new Promise(resolve => server.close(resolve));
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
