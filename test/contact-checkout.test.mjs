/* global AbortSignal, Headers, fetch */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { createApp } from '../src/app.ts';
import { createBackofficeRouter } from '../src/backoffice/backoffice.ts';
import { getConfig } from '../src/config.ts';
import { migrate, openDatabase } from '../src/db.ts';
import { seedDemo } from '../src/seed.ts';

function browser(origin) {
  const cookies = new Map();
  return async (path, { body, key, status = 200 } = {}) => {
    const headers = new Headers();
    if (cookies.size) headers.set('Cookie', Array.from(cookies, ([name, value]) => `${name}=${value}`).join('; '));
    if (body !== undefined) headers.set('Content-Type', 'application/json');
    if (key) headers.set('Idempotency-Key', key);
    const response = await fetch(`${origin}/api${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(8_000),
    });
    for (const cookie of response.headers.getSetCookie()) {
      assert.match(cookie, /; HttpOnly(?:;|$)/);
      assert.match(cookie, /; SameSite=Lax(?:;|$)/);
      const [name, value] = cookie.split(';', 1)[0].split('=');
      if (value) cookies.set(name, value);
      else cookies.delete(name);
    }
    const result = await response.text();
    assert.equal(response.status, status, `${path} returned ${response.status}: ${result}`);
    return result ? JSON.parse(result) : undefined;
  };
}

function confirmationCode(messages, to) {
  const message = messages.findLast(item => item.to === to);
  assert.ok(message, 'Expected delivery to the normalized contact');
  const code = message.text.match(/\b\d{6}\b/)?.[0];
  assert.ok(code, 'Expected a six-digit verification code in the captured delivery');
  return code;
}

test('verified email and mobile checkout link orders and support return sign-in', async () => {
  const db = openDatabase(':memory:');
  let server;
  try {
    migrate(db);
    const staffPassword = randomUUID();
    seedDemo(db, staffPassword);
    const config = getConfig({
      NODE_ENV: 'test',
      CONTACT_VERIFICATION_REQUIRED: 'true',
      CHECKOUT_CONTACT_VERIFICATION_REQUIRED: 'true',
      CONTACT_OTP_SECRET: randomUUID(),
    });
    const emailMessages = [];
    const phoneMessages = [];
    server = createApp(db, config, [createBackofficeRouter(db)], {
      mailer: { send: async message => { emailMessages.push(message); } },
      sms: { send: async message => { phoneMessages.push(message); } },
    }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = `http://127.0.0.1:${server.address().port}`;
    const email = 'test-buyer@example.test';
    const localMobile = '01711 234 567';
    const mobile = '+8801711234567';
    const emailBrowser = browser(origin);
    const phoneBrowser = browser(origin);
    const checkoutSettings = await emailBrowser('/checkout/settings');
    assert.equal(checkoutSettings.verificationRequired, true);
    assert.deepEqual(checkoutSettings.verificationMethods, ['email', 'phone']);
    const product = await emailBrowser('/products/essential-trunk');
    const variant = product.variants.find(item => item.pack === 1 && item.availability >= 2);
    assert.ok(variant, 'Expected an in-stock single-pack demo variant');
    const payload = {
      items: [{ variantId: variant.id, quantity: 1 }],
      paymentMethod: 'cod',
      address: {
        name: 'Verified Buyer', phone: localMobile, street: '1 Test Road',
        area: 'Dhanmondi', district: 'Dhaka', division: 'Dhaka', postalCode: '1209',
      },
    };
    const emailPayload = { ...payload, address: { ...payload.address, email } };
    const emailKey = randomUUID();
    const phoneKey = randomUUID();
    const account = db.prepare('SELECT id FROM users WHERE email = ? OR phone = ?');
    const orderCount = db.prepare('SELECT COUNT(*) AS count FROM orders');
    const stockReserved = db.prepare('SELECT SUM(reserved) AS count FROM stock WHERE variant_id = ?');
    const beforeReserved = stockReserved.get(variant.id).count;

    await emailBrowser('/orders', { body: emailPayload, key: emailKey, status: 428 });
    assert.equal(orderCount.get().count, 0);
    const sendEmail = await emailBrowser('/auth/contact/request', { body: { kind: 'email', contact: email.toUpperCase() }, status: 202 });
    assert.deepEqual(sendEmail, { sent: true });
    await emailBrowser('/auth/contact/request', { body: { kind: 'email', contact: email }, status: 429 });
    assert.equal(emailMessages.length, 1);

    const emailCode = confirmationCode(emailMessages, email);
    const checkoutIdentity = { kind: 'email', contact: email, purpose: 'checkout' };
    const wrongCode = emailCode === '000000' ? '000001' : '000000';
    await emailBrowser('/auth/contact/verify', { body: { ...checkoutIdentity, code: wrongCode }, status: 400 });
    assert.equal(db.prepare('SELECT failed_attempts FROM contact_challenges WHERE contact = ?').get(email).failed_attempts, 1);
    const verifiedEmail = await emailBrowser('/auth/contact/verify', { body: { ...checkoutIdentity, code: emailCode } });
    assert.deepEqual(verifiedEmail, { verified: { kind: 'email', contact: email } });
    assert.deepEqual(await emailBrowser('/auth/contact/status'), verifiedEmail);
    assert.equal(account.get(email, mobile), undefined);
    assert.deepEqual(await emailBrowser('/auth/me'), { user: null });
    await emailBrowser('/auth/contact/verify', { body: { ...checkoutIdentity, code: emailCode }, status: 400 });

    await emailBrowser('/orders', {
      body: { ...emailPayload, address: { ...emailPayload.address, email: 'mismatch@example.test' } },
      key: emailKey, status: 428,
    });
    assert.equal(account.get(email, mobile), undefined);
    const emailOrder = await emailBrowser('/orders', { body: emailPayload, key: emailKey, status: 201 });
    assert.equal(emailOrder.user.email, email);
    assert.equal(emailOrder.user.phone, null);
    assert.equal(emailOrder.user.contactVerified, true);
    assert.equal(emailOrder.order.customer.id, emailOrder.user.id);
    assert.equal(account.get(email, mobile).id, emailOrder.user.id);
    assert.deepEqual((await emailBrowser('/auth/me')).user, emailOrder.user);
    assert.deepEqual((await emailBrowser('/orders')).map(order => order.id), [emailOrder.order.id]);
    const retried = await emailBrowser('/orders', { body: emailPayload, key: emailKey, status: 201 });
    assert.equal(retried.order.id, emailOrder.order.id);
    assert.equal(orderCount.get().count, 1);
    assert.equal(stockReserved.get(variant.id).count, beforeReserved + 1);

    await phoneBrowser('/orders', { body: payload, key: phoneKey, status: 428 });
    await phoneBrowser('/auth/contact/request', { body: { kind: 'phone', contact: localMobile }, status: 202 });
    assert.equal(phoneMessages.length, 1);
    const verifiedPhone = await phoneBrowser('/auth/contact/verify', {
      body: { kind: 'phone', contact: mobile, code: confirmationCode(phoneMessages, mobile), purpose: 'checkout' },
    });
    assert.deepEqual(verifiedPhone, { verified: { kind: 'phone', contact: mobile } });
    assert.equal(account.get(null, mobile), undefined);
    assert.deepEqual(await phoneBrowser('/auth/me'), { user: null });
    const phoneOrder = await phoneBrowser('/orders', { body: payload, key: phoneKey, status: 201 });
    assert.equal(phoneOrder.user.email, null);
    assert.equal(phoneOrder.user.phone, mobile);
    assert.equal(phoneOrder.user.contactVerified, true);
    assert.equal(phoneOrder.order.customer.id, phoneOrder.user.id);
    assert.equal(account.get(null, mobile).id, phoneOrder.user.id);
    assert.deepEqual((await phoneBrowser('/auth/me')).user, phoneOrder.user);
    assert.deepEqual((await phoneBrowser('/orders')).map(order => order.id), [phoneOrder.order.id]);
    assert.equal(orderCount.get().count, 2);
    assert.equal(stockReserved.get(variant.id).count, beforeReserved + 2);

    const customerPath = `/admin/customers/${phoneOrder.user.id}`;
    await phoneBrowser(customerPath, { status: 403 });
    const admin = browser(origin);
    await admin('/auth/login', { body: { email: 'admin@comfort-skin.demo', password: staffPassword } });
    const detail = await admin(customerPath);
    assert.equal(detail.phone, mobile);
    assert.equal(detail.email, null);
    assert.deepEqual(detail.recentOrders.map(order => order.code), [phoneOrder.order.code]);
    const newStaff = { name: 'Inventory Team', email: 'inventory-team@example.test', password: randomUUID(), role: 'inventory' };
    await phoneBrowser('/admin/users', { body: newStaff, status: 403 });
    const createdStaff = await admin('/admin/users', { body: newStaff, status: 201 });
    assert.equal(createdStaff.role, 'inventory');
    assert.equal(createdStaff.password, undefined);
    const staff = browser(origin);
    const staffSession = await staff('/auth/login', { body: { email: newStaff.email, password: newStaff.password } });
    assert.equal(staffSession.user.id, createdStaff.id);
    await staff(customerPath, { status: 403 });

    await phoneBrowser('/auth/logout', { body: {}, status: 204 });
    assert.deepEqual(await phoneBrowser('/auth/me'), { user: null });
    // Move the consumed challenge past the cooldown without delaying the test.
    db.prepare("UPDATE contact_challenges SET created_at = created_at - 120000 WHERE kind = 'phone' AND contact = ?").run(mobile);
    await phoneBrowser('/auth/contact/request', { body: { kind: 'phone', contact: mobile }, status: 202 });
    assert.equal(phoneMessages.length, 2);
    const accountLogin = await phoneBrowser('/auth/contact/verify', {
      body: { kind: 'phone', contact: localMobile, code: confirmationCode(phoneMessages, mobile), purpose: 'account' },
    });
    assert.equal(accountLogin.user.id, phoneOrder.user.id);
    assert.equal(accountLogin.user.contactVerified, true);
    assert.deepEqual((await phoneBrowser('/orders')).map(order => order.id), [phoneOrder.order.id]);
    assert.equal(orderCount.get().count, 2);
  } finally {
    if (server?.listening) {
      await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
    db.close();
  }
});
