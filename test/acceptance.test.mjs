/* global AbortSignal, Headers, console, fetch, process */
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

const serverDir = join(import.meta.dirname, '..');
const password = randomUUID();
const key = () => randomUUID();
const address = {
  name: 'Acceptance Test',
  email: 'acceptance@comfort-skin.demo',
  phone: '01700000111',
  street: '1 Test Road',
  area: 'Dhanmondi',
  district: 'Dhaka',
  division: 'Dhaka',
  postalCode: '1209',
};
const checkout = (variantId, quantity = 1, extras = {}) => ({
  items: [{ variantId, quantity }],
  address,
  paymentMethod: 'cod',
  ...extras,
});

function session(origin) {
  let cookie = '';
  return async (path, { method = 'GET', body, idempotencyKey, status = 200, raw = false } = {}) => {
    const headers = new Headers();
    if (cookie) headers.set('Cookie', cookie);
    if (body !== undefined) headers.set('Content-Type', 'application/json');
    if (idempotencyKey) headers.set('Idempotency-Key', idempotencyKey);
    const response = await fetch(origin + '/api' + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(8_000),
    });
    const nextCookie = response.headers.getSetCookie()[0];
    if (nextCookie) cookie = nextCookie.split(';', 1)[0];
    const result = await response.text();
    const allowed = Array.isArray(status) ? status.includes(response.status) : status === response.status;
    assert.ok(allowed, `${method} ${path} expected ${status}, got ${response.status}: ${result.slice(0, 600)}`);
    if (raw || !result) return result;
    return JSON.parse(result);
  };
}

const post = (api, path, body, options = {}) => api(path, { method: 'POST', body, ...options });
const patch = (api, path, body) => api(path, { method: 'PATCH', body });
const orderPath = (orderId, action) => `/admin/orders/${orderId}/${action}`;

async function staff(origin, loginName, role = loginName) {
  const api = session(origin);
  const login = await post(api, '/auth/login', { email: `${loginName}@comfort-skin.demo`, password });
  assert.equal(login.user.role, role);
  assert.equal((await api('/auth/me')).user.id, login.user.id);
  return api;
}

async function makePort() {
  const listener = createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const { port } = listener.address();
  await new Promise((resolve, reject) => listener.close(error => error ? reject(error) : resolve()));
  return port;
}

async function waitForApi(guest, process) {
  for (let attempt = 0; attempt < 80 && process.exitCode === null; attempt += 1) {
    try {
      assert.equal((await guest('/health')).status, 'ok');
      return;
    } catch {
      await sleep(125);
    }
  }
  throw new Error('The isolated Comfort Skin API did not become healthy.');
}

async function verify(origin) {
  const guest = session(origin);
  const admin = await staff(origin, 'admin');
  const orders = await staff(origin, 'orders');
  const finance = await staff(origin, 'finance');
  const inventory = await staff(origin, 'inventory');
  const marketing = await staff(origin, 'marketing');
  const buyer = await staff(origin, 'pending', 'customer');
  const customer = await staff(origin, 'customer', 'customer');
  const essential = await guest('/products/essential-trunk');
  const everyday = await guest('/products/everyday-boxer-brief');
  const first = essential.variants.find(variant => variant.packSize === 1 && variant.availability >= 10);
  const second = everyday.variants.find(variant => variant.packSize === 1 && variant.availability >= 10);
  assert.ok(first && second, 'Seed is missing both stocked retail variants.');
  assert.ok(essential.images.length >= 3 && everyday.images.length >= 3);
  assert.equal((await guest('/checkout/settings')).currency, 'BDT');

  const codPath = '/admin/checkout-payment/cash-on-delivery';
  const manualPath = '/admin/payment-methods/nagad';
  const shippingPath = '/admin/shipping-methods';
  const launchSettings = await guest('/checkout/settings');
  assert.equal(launchSettings.codEnabled, true);
  assert.equal(launchSettings.verificationRequired, false);
  assert.deepEqual(launchSettings.manualPaymentOptions, []);
  await orders(codPath, { method: 'PATCH', body: { enabled: false }, status: 403 });
  assert.equal((await patch(admin, codPath, { enabled: false })).enabled, false);
  assert.equal((await guest('/checkout/settings')).codEnabled, false);
  await post(guest, '/orders', checkout(first.id), { status: 409, idempotencyKey: key() });
  await patch(admin, codPath, { enabled: true });

  const savedManual = await admin(manualPath, { method: 'PUT', body: {
    accountType: 'merchant', recipient: '01700000999', instructions: 'Use your order reference.', active: true,
  } });
  assert.equal(savedManual.active, false);
  assert.deepEqual((await guest('/checkout/settings')).manualPaymentOptions, []);
  await patch(admin, manualPath, { active: true });
  assert.deepEqual((await guest('/checkout/settings')).manualPaymentOptions, [{ provider: 'nagad' }]);
  await patch(admin, manualPath, { active: false });
  await post(guest, '/orders', checkout(first.id, 1, { paymentMethod: 'manual', manualProvider: 'nagad' }), {
    status: 409, idempotencyKey: key(),
  });

  const express = await admin(shippingPath + '/new', { method: 'PUT', body: { name: 'Express delivery', fee: 12500, active: true } });
  const expressQuote = await post(guest, '/checkout/quote', { items: checkout(first.id).items, shippingMethodId: express.id });
  assert.equal(expressQuote.shipping, 12500);
  const shippingPromotion = await post(marketing, '/admin/discounts', {
    code: 'FREEDELIVERY', kind: 'free_shipping', productIds: [essential.id],
  }, { status: 201 });
  assert.equal(shippingPromotion.kind, 'free_shipping');
  assert.equal(shippingPromotion.value, 0);
  const freeQuote = await post(guest, '/checkout/quote', {
    items: checkout(first.id).items, shippingMethodId: express.id, discountCode: shippingPromotion.code,
  });
  assert.equal(freeQuote.shipping, 0);
  assert.equal(freeQuote.discount, 0);
  assert.equal(freeQuote.total, expressQuote.total - expressQuote.shipping);
  await post(guest, '/checkout/quote', {
    items: checkout(second.id).items, shippingMethodId: express.id, discountCode: shippingPromotion.code,
  }, { status: 400 });
  await admin(shippingPath + '/' + express.id, { method: 'PUT', body: { name: express.name, fee: 15000, active: true } });
  await post(guest, '/orders', checkout(first.id, 1, { shippingMethodId: express.id, expectedTotal: expressQuote.total }), {
    status: 409, idempotencyKey: key(),
  });
  await admin(shippingPath + '/' + express.id, { method: 'PUT', body: { name: express.name, fee: 15000, active: false } });
  await post(guest, '/checkout/quote', { items: checkout(first.id).items, shippingMethodId: express.id }, { status: 409 });

  const locations = await inventory('/admin/locations');
  const warehouse = locations.find(location => location.active);
  assert.ok(warehouse, 'Seed is missing an active inventory location.');
  const stock = async (variantId, locationId = warehouse.id) => {
    const entry = (await inventory('/admin/inventory')).find(row =>
      row.variantId === variantId && row.locationId === locationId,
    );
    assert.ok(entry, `Missing stock row for variant ${variantId} at location ${locationId}.`);
    assert.equal(entry.available, entry.onHand - entry.reserved);
    return { onHand: entry.onHand, reserved: entry.reserved, available: entry.available };
  };

  await guest('/admin/orders', { status: 401 });
  await customer('/admin/orders', { status: 403 });
  await inventory('/admin/discounts', { status: 403 });
  console.log('PASS catalog, admin authentication, and staff role guards');

  const initial = await stock(first.id);
  const orderKey = key();
  const payload = checkout(first.id, 2, { ignoredClientTotal: 1 });
  const order = await post(guest, '/orders', payload, { status: 201, idempotencyKey: orderKey });
  assert.ok(order.customer.id, 'A first guest purchase should create a customer record.');
  assert.equal((await guest('/auth/me')).user, null, 'A purchase must not authenticate an unverified customer.');
  assert.equal(order.status, 'placed');
  assert.equal(order.subtotal, first.price * 2);
  assert.equal(order.total, order.subtotal + order.shipping);
  assert.deepEqual(await stock(first.id), {
    onHand: initial.onHand, reserved: initial.reserved + 2, available: initial.available - 2,
  });
  assert.equal((await post(guest, '/orders', payload, { status: 201, idempotencyKey: orderKey })).id, order.id);
  await post(guest, '/orders', checkout(first.id, 3), { status: 409, idempotencyKey: orderKey });
  assert.equal((await stock(first.id)).reserved, initial.reserved + 2);
  const track = await post(guest, '/orders/track', { code: order.code, phone: address.phone });
  assert.equal(track.id, order.id);
  assert.equal('address' in track || 'customer' in track, false);
  await post(guest, '/orders/track', { code: order.code, phone: '01700000112' }, { status: 404 });
  console.log('PASS guest checkout, server pricing, duplicate retry, stock reservation, and private tracking');

  const collect = { kind: 'collect', amount: order.total, reference: 'Acceptance COD' };
  const pendingReceivable = (await finance('/admin/reports/receivables')).find(row => row.id === order.id);
  assert.equal(pendingReceivable?.balance, order.total);
  const paymentKey = key();
  await post(finance, orderPath(order.id, 'payments'), collect, { status: 409, idempotencyKey: paymentKey });
  assert.equal((await post(orders, orderPath(order.id, 'status'), { status: 'processing' })).status, 'processing');
  assert.equal((await post(orders, orderPath(order.id, 'status'), {
    status: 'shipped', carrier: 'Acceptance Courier', trackingNumber: 'TEST-001',
  })).status, 'shipped');
  assert.deepEqual(await stock(first.id), {
    onHand: initial.onHand - 2, reserved: initial.reserved, available: initial.available - 2,
  });
  assert.equal((await post(orders, orderPath(order.id, 'status'), { status: 'delivered' })).status, 'delivered');
  await post(orders, orderPath(order.id, 'payments'), collect, { status: 403, idempotencyKey: paymentKey });
  assert.equal((await post(finance, orderPath(order.id, 'payments'), collect, { idempotencyKey: paymentKey })).paymentStatus, 'paid');
  assert.equal((await post(finance, orderPath(order.id, 'payments'), collect, { idempotencyKey: paymentKey })).paymentStatus, 'paid');
  const sale = (await finance('/admin/reports/sales')).find(row => row.id === order.id);
  assert.equal(sale.paid, order.total);
  console.log('PASS fulfillment, stock issuance, COD delivery gate, and idempotent payment reconciliation');

  const returns = {
    kind: 'return',
    reason: 'Unopened item',
    items: [{ lineId: order.items[0].id, quantity: 1, restock: true }],
  };
  const returnKey = key();
  const returned = await post(orders, orderPath(order.id, 'returns'), returns, { status: 201, idempotencyKey: returnKey });
  assert.equal(returned.order.items[0].returned, 1);
  const sameReturn = await post(orders, orderPath(order.id, 'returns'), returns, { status: 201, idempotencyKey: returnKey });
  assert.equal(sameReturn.returnId, returned.returnId);
  assert.equal((await stock(first.id)).onHand, initial.onHand - 1);
  const refund = { kind: 'refund', amount: order.items[0].unitPrice, reference: 'Acceptance partial refund' };
  assert.equal((await post(finance, orderPath(order.id, 'payments'), refund, { idempotencyKey: key() })).paymentStatus, 'partially_refunded');
  assert.equal((await finance('/admin/reports/receivables')).some(row => row.id === order.id), false,
    'A refund on a paid order must not create an outstanding receivable.');
  assert.equal((await finance('/admin/dashboard')).receivables, 0);
  const movements = async () => inventory('/admin/stock-movements');
  const orderMovements = (await movements()).filter(row => row.orderId === order.id);
  assert.deepEqual(orderMovements.map(({ reason, onHandDelta, reservedDelta }) => [reason, onHandDelta, reservedDelta]).reverse(), [
    ['order_reserved', 0, 2],
    ['order_shipped', -2, -2],
    ['order_return_restocked', 1, 0],
  ]);
  console.log('PASS return stock ledger, duplicate return protection, and refund accounting');

  const scarce = await post(inventory, '/admin/variants', {
    sku: 'QA-LAST-UNIT', productId: essential.id, color: 'Black', size: 'QA', packSize: 1, price: first.price,
  }, { status: 201 });
  const adjustment = { variantId: scarce.id, locationId: warehouse.id, delta: 1, reason: 'Acceptance race stock' };
  const adjustmentKey = key();
  const adjustmentFirst = await post(inventory, '/admin/inventory/adjust', adjustment, { idempotencyKey: adjustmentKey });
  assert.equal((await post(inventory, '/admin/inventory/adjust', adjustment, { idempotencyKey: adjustmentKey })).id, adjustmentFirst.id);
  const attempts = await Promise.all([key(), key()].map(idempotencyKey =>
    post(guest, '/orders', checkout(scarce.id), { status: [201, 409], idempotencyKey }),
  ));
  const winners = attempts.filter(value => value.id);
  assert.equal(winners.length, 1);
  assert.equal((await stock(scarce.id)).available, 0);
  const unavailableQuote = await post(guest, '/checkout/quote', { items: [{ variantId: scarce.id, quantity: 1 }] }, { status: 409 });
  assert.match(unavailableQuote.error, /no longer available in that quantity/);
  const cancelled = await post(orders, orderPath(winners[0].id, 'status'), { status: 'cancelled' });
  assert.equal(cancelled.status, 'cancelled');
  assert.deepEqual(await stock(scarce.id), { onHand: 1, reserved: 0, available: 1 });
  const release = (await movements()).find(row => row.orderId === cancelled.id && row.reason === 'order_cancelled');
  assert.equal(release.reservedDelta, -1);
  console.log('PASS concurrent last-unit checkout, idempotent adjustment, and cancel stock release');

  const supplier = await post(inventory, '/admin/suppliers', { name: 'Acceptance Supplier' }, { status: 201 });
  const purchase = await post(inventory, '/admin/purchase-orders', {
    supplierId: supplier.id,
    locationId: warehouse.id,
    items: [{ variantId: scarce.id, quantity: 4, unitCost: 1000 }],
  }, { status: 201 });
  const receiptPath = `/admin/purchase-orders/${purchase.id}/receive`;
  const receiptKey = key();
  const receipt = { items: [{ variantId: scarce.id, quantity: 2 }] };
  assert.equal((await post(inventory, receiptPath, receipt, { idempotencyKey: receiptKey })).status, 'partial');
  assert.equal((await post(inventory, receiptPath, receipt, { idempotencyKey: receiptKey })).items[0].received, 2);
  await post(inventory, receiptPath, { items: [{ variantId: scarce.id, quantity: 3 }] }, { status: 409, idempotencyKey: key() });
  assert.equal((await stock(scarce.id)).onHand, 3);
  assert.equal((await post(inventory, receiptPath, receipt, { idempotencyKey: key() })).status, 'received');
  assert.equal((await stock(scarce.id)).onHand, 5);
  const receipts = (await movements()).filter(row => row.reason === `purchase_receipt:${purchase.id}`);
  assert.deepEqual(receipts.map(row => row.onHandDelta), [2, 2]);
  console.log('PASS purchase order partial and full receipt, duplicate receipt, and over-receipt protection');

  await guest('/wholesale/catalog', { status: 401 });
  await buyer('/wholesale/catalog', { status: 403 });
  const priceList = await post(orders, '/admin/wholesale-price-lists', {
    name: 'Acceptance Wholesale',
    minimumQuantity: 3,
    prices: [
      { variantId: second.id, minimumQuantity: 1, unitPrice: 42000 },
      { variantId: second.id, minimumQuantity: 3, unitPrice: 39000 },
    ],
  }, { status: 201 });
  const buyerProfile = await buyer('/wholesale/profile');
  const application = buyerProfile ?? await post(buyer, '/wholesale/applications', {
    businessName: 'Acceptance Shop', contactName: 'Acceptance Buyer', email: 'pending@comfort-skin.demo',
    phone: address.phone, address: '1 Test Road, Dhaka',
  }, { status: 201 });
  assert.equal(application.status, 'pending');
  await buyer('/wholesale/catalog', { status: 403 });
  await patch(orders, '/admin/wholesale-applications/' + application.id, {
    status: 'approved', priceListId: priceList.id, decisionNote: 'Acceptance test only',
  });
  const wholesale = await buyer('/wholesale/catalog');
  assert.equal(wholesale.minimumQuantity, 3);
  assert.deepEqual(wholesale.items.find(item => item.variantId === second.id).breaks, [
    { minimumQuantity: 1, unitPrice: 42000 }, { minimumQuantity: 3, unitPrice: 39000 },
  ]);
  const minimum = await post(buyer, '/wholesale/orders', checkout(second.id, 2), { status: [400, 409], idempotencyKey: key() });
  assert.match(minimum.error, /minimum|MOQ|at least/i);
  const tradeOrder = await post(buyer, '/wholesale/orders', checkout(second.id, 3), { status: 201, idempotencyKey: key() });
  assert.equal(tradeOrder.channel, 'wholesale');
  assert.equal(tradeOrder.subtotal, 39000 * 3);
  assert.equal((await buyer('/orders')).find(item => item.id === tradeOrder.id).channel, 'wholesale');
  assert.equal((await customer('/orders')).some(item => item.id === tradeOrder.id), false);
  assert.equal((await guest('/products/everyday-boxer-brief')).variants.find(item => item.id === second.id).price, second.price);
  console.log('PASS wholesale approval privacy, price tiers, MOQ, and account-owned orders');
  const request = await post(buyer, '/wholesale/requests', checkout(second.id, 3), { status: 201, idempotencyKey: key() });
  assert.equal(request.status, 'pending');
  const quote = await post(orders, '/admin/wholesale-requests/' + request.id + '/quote', { note: 'Local verification only' });
  assert.equal(quote.status, 'quoted');
  const converted = await post(orders, '/admin/wholesale-requests/' + request.id + '/convert', {});
  assert.equal(converted.status, 'ordered');
  assert.equal((await post(orders, '/admin/wholesale-requests/' + request.id + '/convert', {})).orderId, converted.orderId);
  const invoice = await finance('/admin/orders/' + converted.orderId + '/invoice');
  assert.equal(invoice.currency, 'BDT');
  assert.equal(invoice.invoiceNumber, invoice.code);
  assert.equal(invoice.subtotal, 39000 * 3);
  console.log('PASS wholesale request, quote conversion retry, and printable invoice');

  const checkBanner = async (bannerId, visible) => {
    const list = await guest('/banners?placement=hero');
    assert.equal(list.some(item => item.id === bannerId), visible);
  };
  const past = new Date(Date.now() - 60_000).toISOString();
  const future = new Date(Date.now() + 60_000).toISOString();
  const later = new Date(Date.now() + 120_000).toISOString();
  const banner = await post(marketing, '/admin/banners', {
    placement: 'hero', headline: 'Acceptance Campaign', cta: 'Shop now', destination: '/shop',
    desktopImage: '/media/hero.webp', mobileImage: '/media/hero-mobile.webp', alt: 'Acceptance banner', startsAt: future, endsAt: later,
  }, { status: 201 });
  assert.equal(banner.effectiveStatus, 'draft');
  await checkBanner(banner.id, false);
  assert.equal((await marketing(`/admin/banners/${banner.id}/preview`)).headline, banner.headline);
  await guest(`/admin/banners/${banner.id}/preview`, { status: 401 });
  assert.equal((await post(marketing, `/admin/banners/${banner.id}/publish`, {})).effectiveStatus, 'scheduled');
  await checkBanner(banner.id, false);
  assert.equal((await patch(marketing, `/admin/banners/${banner.id}`, { startsAt: past })).effectiveStatus, 'published');
  await checkBanner(banner.id, true);
  const earlier = new Date(Date.now() - 120_000).toISOString();
  assert.equal((await patch(marketing, `/admin/banners/${banner.id}`, { startsAt: earlier, endsAt: past })).effectiveStatus, 'expired');
  await checkBanner(banner.id, false);
  console.log('PASS banner draft, private preview, scheduling, publication, and expiry');

  const discount = await post(marketing, '/admin/discounts', {
    code: 'ACCEPT10', kind: 'percent', value: 10, productIds: [essential.id], redemptionLimit: 1,
  }, { status: 201 });
  const badDiscount = await post(guest, '/orders', checkout(second.id, 1, { discountCode: discount.code }), {
    status: 400, idempotencyKey: key(),
  });
  assert.match(badDiscount.error, /discount/i);
  const couponKey = key();
  const couponPayload = checkout(first.id, 2, { discountCode: discount.code.toLowerCase() });
  const quotePath = '/checkout/quote';
  const scopedQuoteError = await post(guest, quotePath, {
    items: [{ variantId: second.id, quantity: 1 }], discountCode: discount.code,
  }, { status: 400 });
  assert.equal(scopedQuoteError.error, badDiscount.error);
  await post(guest, quotePath, { items: [{ variantId: Number.MAX_SAFE_INTEGER, quantity: 1 }] }, { status: 409 });
  await post(guest, quotePath, { items: [{ variantId: first.id, quantity: 99 }, { variantId: first.id, quantity: 1 }] }, { status: 400 });

  const beforeQuote = await stock(first.id);
  const orderCount = (await orders('/admin/orders')).length;
  const checkoutQuote = await post(guest, quotePath, {
    items: [{ variantId: first.id, quantity: 1 }, { variantId: first.id, quantity: 1 }],
    discountCode: ` ${couponPayload.discountCode} `,
  });
  assert.equal(checkoutQuote.currency, 'BDT');
  assert.deepEqual(checkoutQuote.items, [{ variantId: first.id, quantity: 2, unitPrice: first.price, productName: essential.name }]);
  assert.equal(checkoutQuote.shipping, (await guest('/checkout/settings')).shippingFee);
  assert.equal((await orders('/admin/orders')).length, orderCount);
  assert.deepEqual(await stock(first.id), beforeQuote);
  assert.equal((await marketing('/admin/discounts')).find(row => row.id === discount.id).redeemed, 0);

  const changedTotal = await post(guest, '/orders', { ...couponPayload, expectedTotal: checkoutQuote.total - 1 }, { status: 409, idempotencyKey: couponKey });
  assert.match(changedTotal.error, /order total changed/);
  assert.deepEqual(await stock(first.id), beforeQuote);
  assert.equal((await marketing('/admin/discounts')).find(row => row.id === discount.id).redeemed, 0);

  const discounted = await post(guest, '/orders', { ...couponPayload, expectedTotal: checkoutQuote.total }, { status: 201, idempotencyKey: couponKey });
  assert.equal(discounted.discount, Math.floor(first.price * 2 * 0.1));
  assert.equal(discounted.total, discounted.subtotal - discounted.discount + discounted.shipping);
  for (const field of ['subtotal', 'discount', 'shipping', 'total']) assert.equal(discounted[field], checkoutQuote[field]);
  assert.equal((await post(guest, '/orders', couponPayload, { status: 201, idempotencyKey: couponKey })).id, discounted.id);
  await post(guest, '/orders', couponPayload, { status: 409, idempotencyKey: key() });
  await post(guest, quotePath, { items: couponPayload.items, discountCode: couponPayload.discountCode }, { status: 409 });
  assert.equal((await marketing('/admin/discounts')).find(row => row.id === discount.id).redeemed, 1);
  assert.match(await admin('/admin/reports/sales.csv', { raw: true }), new RegExp(order.code));
  console.log('PASS read-only checkout quote, scoped discount, server totals, single redemption, and sales CSV');

  const productPath = '/admin/products/' + everyday.id;
  await patch(admin, productPath, { boxSizes: '2, 4' });
  assert.deepEqual((await guest('/products/everyday-boxer-brief')).boxSizes, [2, 4]);
  for (const pack of [2, 4, 3]) {
    const payload = checkout(second.id, pack, {
      mixedPacks: [{ variantIds: Array(pack).fill(second.id), quantity: 1 }],
    });
    const boxOrder = await post(guest, '/orders', payload, { status: pack === 3 ? 409 : 201, idempotencyKey: key() });
    if (pack === 3) continue;
    assert.match(boxOrder.packingInstructions, new RegExp(pack + '-piece box'));
    assert.equal(boxOrder.subtotal, second.price * pack);
    await post(orders, orderPath(boxOrder.id, 'status'), { status: 'cancelled' });
  }
  await post(guest, '/admin/variants/remove', { ids: [second.id] }, { status: 401 });
  const beforeRemoval = await admin('/admin/stock-movements');
  const summaryBeforeRemoval = await admin('/admin/dashboard');
  const inventoryBeforeRemoval = await admin('/admin/inventory');
  const removedOnHand = inventoryBeforeRemoval.filter(row => row.variantId === second.id).reduce((sum, row) => sum + row.onHand, 0);
  assert.ok(removedOnHand > 0);
  assert.ok(beforeRemoval.some(movement => movement.variantId === second.id));
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.deepEqual(await post(admin, '/admin/variants/remove', { ids: [second.id] }), { removed: 1 });
  }
  assert.ok(!(await admin('/admin/variants')).some(variant => variant.id === second.id));
  assert.ok(!(await admin('/admin/variants?productId=' + everyday.id)).some(variant => variant.id === second.id));
  assert.ok(!(await admin('/admin/inventory')).some(row => row.variantId === second.id));
  assert.ok(!(await admin('/admin/reports/inventory')).some(row => row.variantId === second.id));
  const summaryAfterRemoval = await admin('/admin/dashboard');
  assert.equal(summaryAfterRemoval.unitsOnHand, summaryBeforeRemoval.unitsOnHand - removedOnHand);
  assert.equal(summaryAfterRemoval.removedUnitsOnHand, removedOnHand);
  assert.ok(!(await guest('/products/everyday-boxer-brief')).variants.some(variant => variant.id === second.id));
  assert.deepEqual(await admin('/admin/stock-movements'), beforeRemoval);
  const disposable = { productId: everyday.id, sku: 'QA-PERMANENT-DELETE', color: 'Test colour', size: 'Test size', price: 49900, active: false };
  const unused = await post(admin, '/admin/variants', disposable, { status: 201 });
  await post(admin, '/admin/variants/remove', { ids: [unused.id] });
  assert.ok((await admin('/admin/variants?removed=1')).some(variant => variant.id === unused.id));
  await post(guest, '/admin/variants/permanent-delete', { ids: [unused.id] }, { status: 401 });
  const deletion = await post(admin, '/admin/variants/permanent-delete', { ids: [second.id, unused.id] });
  assert.deepEqual(deletion.deleted, [unused.id]);
  assert.equal(deletion.blocked[0].sku, second.sku);
  assert.equal((await admin('/admin/variants?removed=1')).some(variant => variant.id === unused.id), false);
  const replacement = await post(admin, '/admin/variants', disposable, { status: 201 });
  assert.ok(replacement.id > unused.id);
  for (const delta of [1, -1]) {
    await post(inventory, '/admin/inventory/adjust', {
      variantId: replacement.id, locationId: warehouse.id, delta, reason: 'Permanent deletion history check',
    }, { idempotencyKey: key() });
  }
  const linked = await post(admin, '/admin/variants/permanent-delete', { ids: [replacement.id] });
  assert.deepEqual(linked, { deleted: [], blocked: [{ sku: disposable.sku, reason: 'Linked order, stock history, or catalog record' }] });
  assert.equal((await stock(replacement.id)).onHand, 0);
  console.log('PASS variant removal hides catalog and inventory rows while preserving the stock ledger');
  const uploadKey = key();
  const upload = {
    name: 'Photo upload QA', slug: 'photo-upload-qa', autoSlug: true, categoryId: essential.category.id, active: true,
    photoVariantSetup: { locationId: warehouse.id, groups: [{
      colour: 'QA Navy', swatch: '#111133', photos: ['/catalog/qa-navy.webp'], price: 10000,
      sizes: [{ size: 'One size', quantity: 2 }],
    }] },
  };
  const saved = await post(admin, '/admin/products', upload, { status: 201, idempotencyKey: uploadKey });
  const retry = await post(admin, '/admin/products', upload, { status: 201, idempotencyKey: uploadKey });
  assert.equal(retry.id, saved.id);
  await post(admin, '/admin/products', { ...upload, name: 'Changed upload' }, { status: 409, idempotencyKey: uploadKey });
  const published = await guest('/products/photo-upload-qa');
  assert.equal(published.variants.length, 1);
  assert.equal(published.variants[0].availability, 2);
  assert.equal(published.images[0].url, '/catalog/qa-navy.webp');
  assert.equal((await admin('/admin/products')).filter(product => product.name === upload.name).length, 1);
  console.log('PASS retrying a photo upload preserves one product, SKU, gallery, and opening stock');
  const scoped = await admin('/admin/shipping-methods/new', { method: 'PUT', body: {
    name: 'Outside Dhaka QA', fee: 12000, active: true, coverage: 'outside_dhaka',
  } });
  const quoteRequest = { items: [{ variantId: published.variants[0].id, quantity: 1 }], shippingMethodId: scoped.id };
  await post(guest, '/checkout/quote', { ...quoteRequest, district: 'Dhaka' }, { status: 409 });
  const scopedQuote = await post(guest, '/checkout/quote', { ...quoteRequest, district: 'Gazipur' });
  assert.equal(scopedQuote.shipping, 12000);
  assert.equal(scoped.coverage, 'outside_dhaka');
  console.log('PASS delivery coverage rejects mismatched districts and applies the configured rate');

}

const dataDir = await mkdtemp(join(tmpdir(), 'comfort-skin-api-'));
const port = await makePort();
const origin = `http://127.0.0.1:${port}`;
const env = {
  ...process.env,
  HOST: '127.0.0.1',
  PORT: String(port),
  NODE_ENV: 'test',
  DATABASE_PATH: join(dataDir, 'acceptance.sqlite'),
  UPLOAD_DIR: join(dataDir, 'uploads'),
  DEMO_PASSWORD: password,
  COOKIE_SECURE: 'false',
};
let child;
let serverLogs = '';
try {
  await promisify(execFile)(process.execPath, ['--experimental-strip-types', 'src/seed.ts'], { cwd: serverDir, env });
  child = spawn(process.execPath, ['--experimental-strip-types', 'src/server.ts'], { cwd: serverDir, env });
  child.stdout.on('data', chunk => { serverLogs += chunk; });
  child.stderr.on('data', chunk => { serverLogs += chunk; });
  await waitForApi(session(origin), child);
  await verify(origin);
  console.log('PASS all Comfort Skin local API acceptance checks');
} catch (error) {
  if (error.stderr) console.error(error.stderr.trim());
  if (serverLogs) console.error(serverLogs.trim());
  throw error;
} finally {
  if (child && child.exitCode === null && child.signalCode === null) {
    child.kill('SIGTERM');
    await once(child, 'exit');
  }
  await rm(dataDir, { recursive: true, force: true });
}
