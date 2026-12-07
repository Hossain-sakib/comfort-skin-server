/* global fetch */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { createApp } from '../src/app.ts';
import { getConfig } from '../src/config.ts';
import { migrate, openDatabase } from '../src/db.ts';
import { createSalesAnalyticsRouter, salesAnalytics } from '../src/backoffice/sales-analytics.ts';
import { seedDemo } from '../src/seed.ts';

test('sales trend separates Dhaka order dates and payment dates and fills quiet days', () => {
  const db = openDatabase(':memory:');
  try {
    migrate(db);
    const insertOrder = db.prepare(`INSERT INTO orders
      (code, customer_name, email, phone, address, channel, status, payment_method, subtotal, total, expires_at, created_at)
      VALUES (?, 'Demo Buyer', '', '+8801711234567', '{}', 'retail', ?, 'cod', ?, ?, 0, ?)`);
    const order = (status, total, date) => Number(insertOrder.run(randomUUID(), status, total, total, date).lastInsertRowid);
    const older = order('delivered', 1000, '2026-11-27 17:59:59');
    order('placed', 2000, '2026-11-27 18:00:00');
    order('cancelled', 3000, '2026-12-01 19:00:00');
    order('expired', 4000, '2026-12-02 02:00:00');
    const returned = order('returned', 1200, '2026-12-02 05:00:00');
    order('processing', 5000, '2026-12-03T17:59:59.999Z');
    order('shipped', 6000, '2026-12-03T18:00:00Z');
    order('delivered', 8000, '2026-12-04 18:00:00');

    const insertEvent = db.prepare(`INSERT INTO payment_events (order_id, kind, amount, reference, event_key, created_at)
      VALUES (?, ?, ?, 'Test event', ?, ?)`);
    const event = (orderId, kind, amount, date) => insertEvent.run(orderId, kind, amount, randomUUID(), date);
    event(older, 'collect', 300, '2026-11-27 17:59:59');
    event(older, 'collect', 1000, '2026-11-29 18:00:00');
    event(returned, 'collect', 400, '2026-12-03 17:59:59');
    event(returned, 'refund', 200, '2026-12-03 17:59:59');
    event(older, 'refund', 500, '2026-12-03 18:00:00');
    event(older, 'refund', 400, '2026-12-04T18:00:00.000Z');

    const now = new Date('2026-12-03T18:15:00Z');
    const row = (date, orders = 0, bookedSales = 0, collected = 0, refunds = 0) => ({
      date, orders, bookedSales, collected, refunds, netCollected: collected - refunds,
    });
    assert.deepEqual(salesAnalytics(db, 7, now), {
      days: 7,
      rows: [
        row('2026-11-28', 1, 2000),
        row('2026-11-29'),
        row('2026-11-30', 0, 0, 1000),
        row('2026-12-01'),
        row('2026-12-02'),
        row('2026-12-03', 1, 5000, 400, 200),
        row('2026-12-04', 1, 6000, 0, 500),
      ],
    });
  } finally {
    db.close();
  }
});

test('sales analytics authorizes sales reporting roles and validates the period', async () => {
  const db = openDatabase(':memory:');
  let server;
  try {
    migrate(db);
    const password = randomUUID();
    seedDemo(db, password);
    const app = createApp(db, getConfig({ NODE_ENV: 'test' }), [createSalesAnalyticsRouter(db)], {});
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = `http://127.0.0.1:${server.address().port}/api`;
    const sales = '/admin/analytics/sales';
    assert.equal((await fetch(origin + sales)).status, 401);

    async function signIn(role) {
      const response = await fetch(origin + '/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: `${role}@comfort-skin.demo`, password }),
      });
      assert.equal(response.status, 200);
      const cookie = response.headers.getSetCookie()[0]?.split(';', 1)[0];
      assert.ok(cookie);
      await response.body.cancel();
      return { Cookie: cookie };
    }

    for (const [role, query, days] of [['finance', '', 30], ['orders', '?days=7', 7], ['admin', '?days=90', 90]]) {
      const response = await fetch(origin + sales + query, { headers: await signIn(role) });
      assert.equal(response.status, 200);
      const result = await response.json();
      assert.equal(result.days, days);
      assert.equal(result.rows.length, days);
      assert.equal(result.rows[0].bookedSales, 0);
    }
    const inventory = await fetch(origin + sales, { headers: await signIn('inventory') });
    assert.equal(inventory.status, 403);
    await inventory.body.cancel();
    const finance = await signIn('finance');
    for (const query of ['?days=60', '?days=7&days=30', '?days=']) {
      const response = await fetch(origin + sales + query, { headers: finance });
      assert.equal(response.status, 400);
      await response.body.cancel();
    }
  } finally {
    if (server?.listening) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    db.close();
  }
});
