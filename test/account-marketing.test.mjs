/* global fetch */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createApp } from '../src/app.ts';
import { hashPassword } from '../src/auth/auth.ts';
import { getConfig } from '../src/config.ts';
import { migrate, openDatabase } from '../src/db.ts';

test('password rotation and Meta settings respect account permissions', async () => {
  const db = openDatabase(':memory:');
  migrate(db);
  const password = 'original-test-password';
  const nextPassword = 'replacement-test-password';
  const createUser = db.prepare('INSERT INTO users (name, email, role, password_hash) VALUES (?, ?, ?, ?)');
  for (const role of ['admin', 'orders']) createUser.run(role, role + '@example.test', role, hashPassword(password));
  const app = createApp(db, getConfig({ NODE_ENV: 'test' }), [], {}).listen(0, '127.0.0.1');
  await once(app, 'listening');
  const origin = 'http://127.0.0.1:' + app.address().port;
  const request = (path, { method = 'GET', body, cookie } = {}) => fetch(origin + '/api' + path, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const login = (role, supplied = password) => request('/auth/login', { method: 'POST', body: { email: role + '@example.test', password: supplied } });
  const session = async (role) => {
    const response = await login(role);
    assert.equal(response.status, 200);
    return response.headers.get('set-cookie').split(';')[0];
  };

  try {
    const admin = await session('admin');
    const otherAdminSession = await session('admin');
    const staff = await session('orders');
    const change = (cookie, currentPassword) => request('/auth/password', {
      method: 'PUT', cookie, body: { currentPassword, newPassword: nextPassword },
    });
    assert.equal((await change(undefined, password)).status, 401);
    assert.equal((await change(admin, 'wrong-password')).status, 403);
    assert.equal((await change(admin, password)).status, 204);
    assert.equal((await login('admin')).status, 401);
    assert.equal((await login('admin', nextPassword)).status, 200);
    assert.equal((await request('/auth/password', { cookie: otherAdminSession })).status, 401);
    assert.equal((await request('/auth/password', { cookie: admin })).status, 200);
    assert.equal((await change(staff, password)).status, 204);

    const publicSettings = () => request('/marketing/meta');
    const save = (cookie, pixelId) => request('/admin/marketing/meta', {
      method: 'PUT', cookie, body: { pixelId, enabled: true },
    });
    assert.deepEqual(await (await publicSettings()).json(), { pixelId: '' });
    assert.equal((await save(staff, '1234567890')).status, 403);
    assert.equal((await save(admin, 'invalid')).status, 400);
    assert.equal((await save(admin, '1234567890')).status, 200);
    const settings = await publicSettings();
    assert.equal(settings.headers.get('x-frame-options'), 'DENY');
    assert.equal(settings.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await settings.json(), { pixelId: '1234567890' });
  } finally {
    await new Promise((resolve) => app.close(resolve));
    db.close();
  }
});
