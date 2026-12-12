/* global fetch, Response */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createApp } from '../src/app.ts';
import { hashPassword } from '../src/auth/auth.ts';
import { createBackofficeRouter } from '../src/backoffice/backoffice.ts';
import { getConfig } from '../src/config.ts';
import { migrate, openDatabase } from '../src/db.ts';

test('password rotation and Meta settings respect account permissions', async (t) => {
  const db = openDatabase(':memory:');
  migrate(db);
  const password = 'original-test-password';
  const nextPassword = 'replacement-test-password';
  const createUser = db.prepare('INSERT INTO users (name, email, role, password_hash) VALUES (?, ?, ?, ?)');
  for (const role of ['admin', 'orders']) createUser.run(role, role + '@example.test', role, hashPassword(password));
  const app = createApp(db, getConfig({ NODE_ENV: 'test', META_CREDENTIALS_SECRET: 'fixture-encryption-secret-at-least-32-characters' }), [createBackofficeRouter(db)], {}).listen(0, '127.0.0.1');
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
    const staffInput = { name: 'New orders staff', email: 'new-staff@example.test', role: 'orders', password };
    const addStaff = (cookie) => request('/admin/users', { method: 'POST', cookie, body: staffInput });
    assert.equal((await addStaff(staff)).status, 403);
    const created = await addStaff(admin);
    assert.equal(created.status, 201);
    const { id } = await created.json();
    const loginStaff = await request('/auth/login', { method: 'POST', body: { email: staffInput.email, password } });
    assert.equal(loginStaff.status, 200);
    const staffCookie = loginStaff.headers.get('set-cookie').split(';')[0];
    assert.equal((await request('/admin/orders', { cookie: staffCookie })).status, 200);
    assert.equal((await request('/admin/users', { cookie: staffCookie })).status, 403);
    const suspended = await request('/admin/users/' + id, { method: 'PATCH', cookie: admin, body: { active: false } });
    assert.equal(suspended.status, 200);
    assert.equal((await request('/admin/orders', { cookie: staffCookie })).status, 401);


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
    const accessToken = 'fixture-meta-access-token';
    const connect = await request('/admin/marketing/meta', {
      method: 'PUT', cookie: admin, body: { pixelId: '1234567890', enabled: true, accessToken },
    });
    assert.deepEqual(await connect.json(), { pixelId: '1234567890', enabled: true, tokenSaved: true, conversionsAvailable: true });
    const row = db.prepare('SELECT conversions_token FROM meta_marketing').get();
    assert.ok(row.conversions_token && !row.conversions_token.includes(accessToken));
    const originalFetch = globalThis.fetch;
    let testSent = false;
    t.mock.method(globalThis, 'fetch', async (url, options) => {
      if (url !== 'https://graph.facebook.com/v25.0/1234567890/events') return originalFetch(url, options);
      assert.equal(options.headers.Authorization, 'Bearer ' + accessToken);
      assert.equal(JSON.parse(options.body).test_event_code, 'TEST123');
      testSent = true;
      return Response.json({ events_received: 1 });
    });
    const testEvent = (cookie) => request('/admin/marketing/meta/test', {
      method: 'POST', cookie, body: { testCode: 'TEST123' },
    });
    assert.equal((await testEvent(staff)).status, 403);
    assert.equal(testSent, false);
    assert.deepEqual(await (await testEvent(admin)).json(), { accepted: true });
    assert.equal(testSent, true);
    assert.deepEqual(await (await publicSettings()).json(), { pixelId: '1234567890' });
    const disconnect = await request('/admin/marketing/meta', {
      method: 'PUT', cookie: admin, body: { pixelId: '1234567890', enabled: true, disconnect: true },
    });
    assert.equal((await disconnect.json()).tokenSaved, false);
    assert.equal((await testEvent(admin)).status, 409);

  } finally {
    await new Promise((resolve) => app.close(resolve));
    db.close();
  }
});
