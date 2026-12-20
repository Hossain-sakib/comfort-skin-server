import { checkoutShippingMethod, shippingMethodId, shippingMethods } from './shipping-settings.ts';
import { cashOnDeliveryEnabled, manualPaymentOptions, manualPaymentProvider, type ManualPaymentOption } from './payment-settings.ts';
import { createHash, randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { z } from 'zod';
import { requireRoles, startSession } from '../auth/auth.ts';
import { getConfig } from '../config.ts';
import type { Config } from '../config.ts';
import { emailContact, phoneContact } from '../auth/contact.ts';
import type { ContactKind } from '../auth/contact.ts';
import { createUnverifiedCheckoutCustomer, customerForCheckout } from '../auth/contact-auth.ts';
import { all, audit, HttpError, isoDate, one, run, transaction } from '../db.ts';
import { changeStock, expireReservations, finishReservation, reserveLine, verifyCheckoutStock } from './stock.ts';
import { consumeDiscount, resolveDiscount } from '../backoffice/promotions.ts';
import type { User } from '../types.ts';

export { changeStock, expireReservations };

const id = z.coerce.number().safe().int().positive();
const amount = z.number().safe().int().min(0);
const email = z.union([emailContact, z.literal('')]).default('');
const phone = phoneContact;

const items = z.array(z.object({ variantId: id, quantity: z.number().safe().int().min(1).max(10000) }))
  .min(1).max(100);
const field = z.string().trim().min(1).max(120);
const optionalField = z.string().trim().max(120).optional();
const paymentMethod = z.enum(['cod', 'manual']);
const discountCode = z.string().trim().max(40).transform((code) => code.toUpperCase()).optional();

const mixedPacks = z.array(z.object({ variantIds: z.array(id).min(2).max(12), quantity: z.number().int().min(1).max(99) })).max(33).optional();

const quoteInput = z.object({ items, discountCode, shippingMethodId: shippingMethodId.optional() });
const orderInput = z.object({
  items,
  customer: z.object({ name: field, phone, email }),
  address: z.object({ line1: field, line2: optionalField, area: field, city: field, district: field, postalCode: optionalField, division: optionalField }),
  paymentMethod, manualProvider: manualPaymentProvider.optional(), shippingMethodId: shippingMethodId.optional(), discountCode, mixedPacks,
});
const retailInput = z.object({
  items,
  address: z.object({ name: field, phone, email, street: field, line2: optionalField, area: field, district: field, division: field, postalCode: optionalField }),
  paymentMethod, manualProvider: manualPaymentProvider.optional(), shippingMethodId: shippingMethodId.optional(), discountCode, mixedPacks, expectedTotal: amount.optional(),
});

type OrderInput = z.input<typeof orderInput>;
type Channel = 'retail' | 'wholesale';
type PaymentMethod = z.infer<typeof paymentMethod>;
type PaymentStatus = 'pending' | 'paid' | 'partially_refunded' | 'refunded';

interface OrderRow {
  id: number; code: string; customer_id: number | null; customer_name: string; email: string; phone: string;
  address: string; status: 'placed' | 'processing' | 'shipped' | 'delivered' | 'cancelled' | 'expired' | 'returned';
  channel: Channel; payment_method: PaymentMethod; payment_status: PaymentStatus;
  subtotal: number; discount: number; shipping: number; total: number; discount_code: string | null;
  packing_instructions: string;
  carrier: string | null; tracking_number: string | null;
  manual_payment: string | null;
  shipping_method: string | null;
  expires_at: number; created_at: string; updated_at: string;
}
interface OrderLineRow {
  id: number; variant_id: number; product_name: string; sku: string; color: string; size: string;
  pack_size: number; quantity: number; unit_price: number; returned: number;
}
interface VariantPrice {
  id: number; product_id: number; product_name: string; sku: string; color: string; size: string; pack_size: number; price: number;
}
type OrderSettings = Pick<Config, 'shippingFee' | 'reservationMinutes'> & Partial<Pick<Config, 'environment'>>;

/** Providers initialize local state; live callbacks are not enabled. */
export interface PaymentProvider {
  initialState(total: number): PaymentStatus;
}
const awaitingCollection: PaymentProvider = {
  initialState: (total) => total === 0 ? 'paid' : 'pending',
};
const paymentProviders: Record<PaymentMethod, PaymentProvider> = { cod: awaitingCollection, manual: awaitingCollection };

function sha(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

function validatedKey(key: string | undefined) {
  if (!key || !/^[A-Za-z0-9_:.-]{8,128}$/.test(key)) throw new HttpError(400, 'Supply a valid Idempotency-Key header.');
  return key;
}

function orderRow(db: DatabaseSync, orderId: number) {
  const model = one<OrderRow>(db, 'SELECT * FROM orders WHERE id = ?', orderId);
  if (!model) throw new HttpError(404, 'Order was not found.');
  return model;
}

export function getOrder(db: DatabaseSync, orderId: number) {
  const order = orderRow(db, orderId);
  const lines = all<OrderLineRow>(db, `SELECT l.*, COALESCE(SUM(rl.quantity), 0) AS returned
    FROM order_lines l LEFT JOIN order_return_lines rl ON rl.line_id = l.id
    WHERE l.order_id = ? GROUP BY l.id ORDER BY l.id`, order.id);
  return {
    id: order.id, code: order.code, reference: order.code, channel: order.channel,
    status: order.status, paymentMethod: order.payment_method, paymentStatus: order.payment_status,
    manualPayment: order.manual_payment ? JSON.parse(order.manual_payment) as ManualPaymentOption : undefined,
    subtotal: order.subtotal, discount: order.discount, shipping: order.shipping, shippingMethod: order.shipping_method ?? undefined, total: order.total, discountCode: order.discount_code,
    createdAt: isoDate(order.created_at), updatedAt: isoDate(order.updated_at), expiresAt: new Date(order.expires_at).toISOString(),
    packingInstructions: order.packing_instructions || undefined,
    carrier: order.carrier, trackingNumber: order.tracking_number,
    customer: { id: order.customer_id, name: order.customer_name, email: order.email, phone: order.phone },
    address: JSON.parse(order.address) as z.output<typeof orderInput>['address'],
    items: lines.map((line) => ({
      id: line.id, lineId: line.id, variantId: line.variant_id, name: line.product_name, productName: line.product_name,
      sku: line.sku, color: line.color, size: line.size, pack: line.pack_size, quantity: line.quantity,
      price: line.unit_price, unitPrice: line.unit_price, returned: line.returned,
    })),
  };
}

function prepareLines(db: DatabaseSync, requested: { variantId: number; quantity: number }[], channel: Channel,
  allowDemo: boolean, overrides?: { variantId: number; unitPrice: number }[]) {
  const counts = new Map<number, number>();
  for (const item of requested) counts.set(item.variantId, (counts.get(item.variantId) ?? 0) + item.quantity);
  const prices = new Map(overrides?.map((line) => [line.variantId, line.unitPrice]));
  return [...counts].sort(([a], [b]) => a - b).map(([variantId, quantity]) => {
    if (quantity > (channel === 'retail' ? 99 : 10000)) throw new HttpError(400, 'Requested quantity exceeds the limit for a variant.');
    const variant = one<VariantPrice>(db, `SELECT v.*, p.name AS product_name FROM variants v
      JOIN products p ON p.id = v.product_id JOIN categories c ON c.id = p.category_id
      WHERE v.id = ? AND v.active = 1 AND p.active = 1 AND c.active = 1 AND (? = 1 OR p.demo = 0)`, variantId, Number(allowDemo));
    if (!variant) throw new HttpError(409, 'A selected product is no longer available.');
    const unitPrice = overrides ? prices.get(variantId) : variant.price;
    if (unitPrice === undefined || !Number.isSafeInteger(unitPrice) || unitPrice < 0) {
      throw new HttpError(400, 'A selected SKU has no valid price for this order.');
    }
    return { ...variant, variantId, productId: variant.product_id, quantity, unitPrice };
  });
}

function priceOrder(db: DatabaseSync, lines: ReturnType<typeof prepareLines>, shippingFee: number, code?: string) {
  const subtotal = lines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0);
  if (!Number.isSafeInteger(subtotal)) throw new HttpError(400, 'Order value is outside the supported range.');
  const discount = resolveDiscount(db, code, lines);
  const reduction = discount?.amount ?? 0;
  const shipping = discount?.freeShipping ? 0 : shippingFee;
  const total = subtotal - reduction + shipping;
  if (!Number.isSafeInteger(total)) throw new HttpError(400, 'Order value is outside the supported range.');
  return { subtotal, discount, reduction, shipping, total };
}

function quoteCheckout(db: DatabaseSync, input: z.output<typeof quoteInput>, config: Config) {
  return transaction(db, () => {
    const lines = prepareLines(db, input.items, 'retail', config.environment !== 'production');
    const { subtotal, reduction, shipping, total } = priceOrder(db, lines, checkoutShippingMethod(db, config.shippingFee, input.shippingMethodId).fee, input.discountCode);
    const now = Date.now();
    for (const line of lines) verifyCheckoutStock(db, line.variantId, line.quantity, now);
    return {
      currency: 'BDT', subtotal, shipping, discount: reduction, total,
      items: lines.map(({ variantId, quantity, unitPrice, product_name }) => ({ variantId, quantity, unitPrice, productName: product_name })),
    };
  }, 'DEFERRED');
}

export function placeOrder(db: DatabaseSync, options: {
  input: OrderInput;
  actor?: User;
  idempotencyKey: string | undefined;
  channel?: Channel;
  priceLines?: { variantId: number; unitPrice: number }[];
  settings?: OrderSettings;
  exchangeFor?: number;
  customerId?: number | null;
  verifiedRetailCheckout?: boolean;
  expectedTotal?: number;
  enforceCheckoutPaymentSettings?: boolean;
  createCheckoutAccount?: boolean;
}) {
  const input = orderInput.parse(options.input);
  const channel = options.channel ?? 'retail';
  const settings = options.settings ?? getConfig();
  const contactKey = input.customer.email || input.customer.phone;
  const key = sha(`${channel}:${options.actor?.id ?? contactKey}:${validatedKey(options.idempotencyKey)}`);
  const signature = sha(JSON.stringify({ ...input, items: [...input.items].sort((a, b) => a.variantId - b.variantId), exchangeFor: options.exchangeFor }));
  // Commit expired releases even if the subsequent checkout no longer qualifies.
  expireReservations(db);
  return transaction(db, () => {
    const existing = one<{ request_hash: string; order_id: number }>(db, 'SELECT request_hash, order_id FROM order_idempotency WHERE idempotency_key = ?', key);
    if (existing) {
      if (existing.request_hash !== signature) throw new HttpError(409, 'This checkout key already belongs to a different order.');
      return getOrder(db, existing.order_id);
    }
    if (options.enforceCheckoutPaymentSettings && input.paymentMethod === 'cod' && !cashOnDeliveryEnabled(db)) {
      throw new HttpError(409, 'Cash on delivery is no longer available. Refresh checkout to see available payment options.');
    }
    if (options.verifiedRetailCheckout && options.actor) {
      const open = one<{ count: number }>(db, `SELECT COUNT(*) AS count FROM orders
        WHERE customer_id = ? AND channel = 'retail' AND status IN ('placed', 'processing')`, options.actor.id)!;
      if (open.count >= 3) throw new HttpError(429, 'You have several orders awaiting shipment. Contact support to place another order.');
    }
    const allowDemo = options.exchangeFor !== undefined || settings.environment !== 'production';
    const lines = prepareLines(db, input.items, channel, allowDemo, options.priceLines);
    const remaining = new Map(lines.map((line) => [line.id, line.quantity]));
    const packingInstructions = (input.mixedPacks ?? []).map(({ variantIds, quantity }) => {
      const pieces = variantIds.map((variantId) => {
        const line = lines.find((candidate) => candidate.id === variantId);
        const available = remaining.get(variantId) ?? 0;
        if (!line || line.pack_size !== 1 || available < quantity) throw new HttpError(400, 'The mixed box does not match the selected items.');
        remaining.set(variantId, available - quantity);
        return line;
      });
      const [first, ...rest] = pieces;
      if (!first || rest.some((line) => line.product_id !== first.product_id || line.size !== first.size)) {
        throw new HttpError(400, 'Each mixed box must contain items of the same product and size.');
      }
      const product = one<{ box_sizes: string }>(db, 'SELECT box_sizes FROM products WHERE id = ?', first.product_id);
      if (!product?.box_sizes.split(',').includes(String(pieces.length))) {
        throw new HttpError(409, 'This box size is no longer available for the product. Update your cart before checking out.');
      }
      return `${quantity} × ${pieces.length}-piece box, ${first.product_name}, ${first.size} — ${pieces.map(piece => piece.color).join(' / ')}`;
    }).join('\n');
    const codeForPricing = channel === 'retail' && !options.exchangeFor ? input.discountCode : undefined;
    const delivery = options.enforceCheckoutPaymentSettings ? checkoutShippingMethod(db, settings.shippingFee, input.shippingMethodId) : undefined;
    const { subtotal, discount, reduction, shipping, total } = priceOrder(db, lines, options.exchangeFor ? 0 : delivery?.fee ?? settings.shippingFee, codeForPricing);
    if (options.expectedTotal !== undefined && options.expectedTotal !== total) {
      throw new HttpError(409, 'Your order total changed. Review the updated total before placing your order.');
    }
    const code = 'CS-' + randomBytes(10).toString('hex').toUpperCase();
    const expiry = Date.now() + settings.reservationMinutes * 60_000;
    const customerId = options.customerId === undefined
      ? options.actor?.id ?? (options.createCheckoutAccount ? createUnverifiedCheckoutCustomer(db, input.customer) : null)
      : options.customerId;
    const insert = run(db, `INSERT INTO orders (code, customer_id, customer_name, email, phone, address, channel, payment_method,
      payment_status, subtotal, discount, shipping, total, discount_code, expires_at, packing_instructions) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    code, customerId, input.customer.name, input.customer.email, input.customer.phone, JSON.stringify(input.address), channel,
    input.paymentMethod, paymentProviders[input.paymentMethod].initialState(total), subtotal, reduction, shipping, total, discount ? input.discountCode ?? null : null, expiry, packingInstructions);
    const orderId = Number(insert.lastInsertRowid);
    if (delivery) run(db, 'UPDATE orders SET shipping_method = ? WHERE id = ?', delivery.name, orderId);
    if (input.manualProvider) {
      const option = input.paymentMethod === 'manual' && manualPaymentOptions(db).find(entry => entry.provider === input.manualProvider);
      if (!option) throw new HttpError(409, 'This payment method is no longer available. Choose another method.');
      run(db, 'UPDATE orders SET manual_payment = ? WHERE id = ?', JSON.stringify(option), orderId);
    }
    for (const line of lines) {
      const insertLine = run(db, `INSERT INTO order_lines (order_id, variant_id, sku, product_name, color, size, pack_size, quantity, unit_price)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, orderId, line.id, line.sku, line.product_name, line.color, line.size, line.pack_size, line.quantity, line.unitPrice);
      reserveLine(db, { orderId, lineId: Number(insertLine.lastInsertRowid), variantId: line.id, quantity: line.quantity, actorId: options.actor?.id });
    }
    if (discount) consumeDiscount(db, discount.id);
    run(db, 'INSERT INTO order_idempotency (idempotency_key, request_hash, order_id) VALUES (?, ?, ?)', key, signature, orderId);
    audit(db, { actorId: options.actor?.id, action: options.exchangeFor ? 'place_exchange_order' : 'place_order', entity: 'order', entityId: orderId,
      details: { channel, total, exchangeFor: options.exchangeFor } });
    return getOrder(db, orderId);
  });
}

const transitionInput = z.object({
  status: z.enum(['processing', 'shipped', 'delivered', 'cancelled']),
  trackingNumber: z.string().trim().max(120).optional(),
  carrier: optionalField,
});

export function transitionOrder(db: DatabaseSync, orderId: number, input: z.infer<typeof transitionInput>, actor: User) {
  expireReservations(db);
  return transaction(db, () => {
    const order = orderRow(db, orderId);
    if (input.status === order.status) return getOrder(db, orderId);
    if (input.status === 'cancelled') {
      if (!['placed', 'processing'].includes(order.status)) throw new HttpError(409, 'Only orders awaiting shipment can be cancelled.');
      finishReservation(db, orderId, 'released', 'order_cancelled', actor.id);
    } else {
      const permitted = { processing: ['placed'], shipped: ['placed', 'processing'], delivered: ['shipped'] };
      if (!permitted[input.status].includes(order.status)) throw new HttpError(409, 'This fulfillment change is unavailable at the current order status.');
      if (input.status === 'shipped') {
        if (order.payment_method === 'manual' && order.payment_status !== 'paid') throw new HttpError(409, 'Record payment before shipping a manual-payment order.');
        if (!(input.trackingNumber || input.carrier)) throw new HttpError(400, 'Enter a carrier or tracking number when shipping.');
        finishReservation(db, orderId, 'issued', 'order_shipped', actor.id);
      }
    }
    run(db, 'UPDATE orders SET status = ?, tracking_number = COALESCE(?, tracking_number), carrier = COALESCE(?, carrier), updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      input.status, input.trackingNumber || null, input.carrier || null, orderId);
    audit(db, { actorId: actor.id, action: 'change_order_status', entity: 'order', entityId: orderId,
      details: { from: order.status, to: input.status, trackingNumber: input.trackingNumber, carrier: input.carrier } });
    return getOrder(db, orderId);
  });
}

const paymentInput = z.object({
  kind: z.enum(['collect', 'refund']), amount: amount.optional(), reference: field,
});

export function recordPayment(db: DatabaseSync, orderId: number, input: z.infer<typeof paymentInput>, key: string | undefined, actor: User) {
  const eventKey = 'payment:' + sha(`${orderId}:${validatedKey(key)}`);
  return transaction(db, () => {
    const order = orderRow(db, orderId);
    const prior = one<{ kind: string; amount: number; reference: string }>(db, 'SELECT kind, amount, reference FROM payment_events WHERE event_key = ?', eventKey);
    if (prior) {
      if (prior.kind !== input.kind || prior.reference !== input.reference || (input.amount !== undefined && prior.amount !== input.amount)) {
        throw new HttpError(409, 'This payment key already belongs to a different event.');
      }
      return getOrder(db, orderId);
    }
    const sums = one<{ collected: number; refunded: number }>(db, `SELECT
        COALESCE(SUM(CASE WHEN kind = 'collect' THEN amount ELSE 0 END), 0) AS collected,
        COALESCE(SUM(CASE WHEN kind = 'refund' THEN amount ELSE 0 END), 0) AS refunded
      FROM payment_events WHERE order_id = ?`, orderId) ?? { collected: 0, refunded: 0 };
    const eventAmount = input.amount ?? (input.kind === 'collect' ? order.total : sums.collected - sums.refunded);
    if (eventAmount <= 0) throw new HttpError(400, 'Payment amount must be greater than zero.');
    let status: PaymentStatus;
    if (input.kind === 'collect') {
      if (order.payment_status !== 'pending' || ['cancelled', 'expired', 'returned'].includes(order.status)) {
        throw new HttpError(409, 'Payment cannot be collected on this order.');
      }
      if (order.payment_method === 'cod' && order.status !== 'delivered') {
        throw new HttpError(409, 'Mark the COD order delivered before reconciling payment.');
      }
      if (eventAmount !== order.total) throw new HttpError(400, 'A payment must equal the full unpaid total.');
      status = 'paid';
    } else {
      if (eventAmount > sums.collected - sums.refunded) throw new HttpError(400, 'Refund exceeds the amount available.');
      status = sums.refunded + eventAmount === sums.collected ? 'refunded' : 'partially_refunded';
    }
    run(db, 'INSERT INTO payment_events (order_id, actor_id, kind, amount, reference, event_key) VALUES (?, ?, ?, ?, ?, ?)',
      orderId, actor.id, input.kind, eventAmount, input.reference, eventKey);
    run(db, 'UPDATE orders SET payment_status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', status, orderId);
    audit(db, { actorId: actor.id, action: input.kind === 'collect' ? 'record_payment' : 'record_refund', entity: 'order', entityId: orderId,
      details: { amount: eventAmount, status, reference: input.reference } });
    return getOrder(db, orderId);
  });
}

const returnInput = z.object({
  kind: z.enum(['return', 'exchange']),
  reason: field,
  items: z.array(z.object({ lineId: id, quantity: z.number().safe().int().positive(), restock: z.boolean() })).min(1).max(100),
  replacementItems: items.optional(),
});

function restockReturnedLine(db: DatabaseSync, orderId: number, returnId: number, line: OrderLineRow,
  quantity: number, restock: boolean, actor: User) {
  run(db, 'INSERT INTO order_return_lines (return_id, line_id, quantity, restock) VALUES (?, ?, ?, ?)', returnId, line.id, quantity, restock ? 1 : 0);
  const sources = all<{ location_id: number; available: number }>(db, `SELECT a.location_id,
      a.quantity - COALESCE(SUM(ra.quantity), 0) AS available
    FROM order_allocations a LEFT JOIN order_return_allocations ra
      ON ra.line_id = a.line_id AND ra.location_id = a.location_id
    WHERE a.line_id = ? AND a.state = 'issued' GROUP BY a.location_id HAVING available > 0 ORDER BY a.location_id`, line.id);
  let remaining = quantity;
  for (const source of sources) {
    const count = Math.min(remaining, source.available);
    run(db, 'INSERT INTO order_return_allocations (return_id, line_id, location_id, quantity) VALUES (?, ?, ?, ?)',
      returnId, line.id, source.location_id, count);
    if (restock) changeStock(db, { locationId: source.location_id, variantId: line.variant_id, onHandDelta: count, reservedDelta: 0,
      reason: 'order_return_restocked', actorId: actor.id, orderId });
    remaining -= count;
    if (!remaining) break;
  }
  if (remaining) throw new HttpError(409, 'Some items have already been returned or were not shipped.');
}

export function recordReturn(db: DatabaseSync, orderId: number, input: z.infer<typeof returnInput>, key: string | undefined, actor: User,
  settings: OrderSettings) {
  const eventKey = 'return:' + sha(`${orderId}:${validatedKey(key)}`);
  const requestHash = sha(JSON.stringify(input));
  return transaction(db, () => {
    const prior = one<{ id: number; request_hash: string; replacement_order_id: number | null }>(db,
      'SELECT id, request_hash, replacement_order_id FROM order_returns WHERE event_key = ?', eventKey);
    if (prior) {
      if (prior.request_hash !== requestHash) throw new HttpError(409, 'This return key already belongs to a different return.');
      return { order: getOrder(db, orderId), returnId: prior.id, replacementOrderId: prior.replacement_order_id };
    }
    const order = getOrder(db, orderId);
    if (order.status !== 'delivered') throw new HttpError(409, 'Returns must be linked to a delivered order.');
    if (new Set(input.items.map((item) => item.lineId)).size !== input.items.length) throw new HttpError(400, 'List each return order line once.');
    const returnedQuantity = input.items.reduce((sum, item) => sum + item.quantity, 0);
    const replacementQuantity = input.replacementItems?.reduce((sum, item) => sum + item.quantity, 0) ?? 0;
    if (input.kind === 'exchange' && (replacementQuantity === 0 || replacementQuantity > returnedQuantity)) {
      throw new HttpError(400, 'Select replacement quantities no greater than the items returned.');
    }
    if (input.kind === 'return' && replacementQuantity) throw new HttpError(400, 'Choose exchange to dispatch replacements.');
    const model = run(db, 'INSERT INTO order_returns (order_id, actor_id, kind, reason, event_key, request_hash) VALUES (?, ?, ?, ?, ?, ?)',
      orderId, actor.id, input.kind, input.reason, eventKey, requestHash);
    const returnId = Number(model.lastInsertRowid);
    for (const item of input.items) {
      const line = one<OrderLineRow>(db, 'SELECT * FROM order_lines WHERE id = ? AND order_id = ?', item.lineId, orderId);
      if (!line) throw new HttpError(400, 'A selected line does not belong to this order.');
      restockReturnedLine(db, orderId, returnId, line, item.quantity, item.restock, actor);
    }
    let replacementOrderId: number | null = null;
    if (input.kind === 'exchange' && input.replacementItems) {
      const replacement = placeOrder(db, {
        input: { items: input.replacementItems, customer: order.customer, address: order.address, paymentMethod: 'manual' },
        idempotencyKey: 'exchange:' + eventKey, actor, settings, channel: order.channel, exchangeFor: orderId, customerId: order.customer.id,
        priceLines: input.replacementItems.map((item) => ({ variantId: item.variantId, unitPrice: 0 })),
      });
      replacementOrderId = replacement.id;
      run(db, 'UPDATE order_returns SET replacement_order_id = ? WHERE id = ?', replacement.id, returnId);
    }
    const finished = getOrder(db, orderId).items.every((line) => line.returned === line.quantity);
    if (finished) run(db, "UPDATE orders SET status = 'returned', updated_at = CURRENT_TIMESTAMP WHERE id = ?", orderId);
    audit(db, { actorId: actor.id, action: 'order_' + input.kind, entity: 'order', entityId: orderId,
      details: { returnId, reason: input.reason, items: input.items, replacementOrderId } });
    return { order: getOrder(db, orderId), returnId, replacementOrderId };
  });
}

export function createCommerceRouter(db: DatabaseSync, config: Config, verificationMethods: ContactKind[] = []) {
  const router = Router();
  router.get('/checkout/settings', (_req, res) => res.json({
    currency: 'BDT', shippingFee: config.shippingFee, verificationRequired: config.checkoutContactVerificationRequired, verificationMethods,
    codEnabled: cashOnDeliveryEnabled(db),
    shippingMethods: shippingMethods(db, config.shippingFee),
    manualPaymentOptions: manualPaymentOptions(db).map(({ provider }) => ({ provider })),
  }));
  router.post('/checkout/quote', (req, res) => {
    res.json(quoteCheckout(db, quoteInput.parse(req.body), config));
  });
  router.post('/orders', (req, res) => {
    const input = retailInput.parse(req.body);
    if (input.paymentMethod === 'manual' && !input.manualProvider) {
      throw new HttpError(400, 'Choose an enabled payment method or cash on delivery.');
    }
    const { name, email: contactEmail, phone: mobile, street, district, ...address } = input.address;
    const customer = { name, email: contactEmail, phone: mobile };
    const orderOptions = {
      input: { items: input.items, customer,
        address: { ...address, line1: street, city: district, district },
        paymentMethod: input.paymentMethod, manualProvider: input.manualProvider, shippingMethodId: input.shippingMethodId, discountCode: input.discountCode, mixedPacks: input.mixedPacks },
      actor: req.user, idempotencyKey: req.get('Idempotency-Key'), settings: config, expectedTotal: input.expectedTotal, enforceCheckoutPaymentSettings: true,
    };
    if (!config.checkoutContactVerificationRequired) {
      if (req.user && req.user.role !== 'customer') throw new HttpError(403, 'Sign out of the staff account to check out.');
      res.status(201).json(placeOrder(db, { ...orderOptions, createCheckoutAccount: !req.user }));
      return;
    }
    expireReservations(db);
    const { order, user } = transaction(db, () => {
      const user = customerForCheckout(db, req, customer);
      const input = { ...orderOptions.input, customer: { ...customer, email: user.email ?? '' } };
      const order = placeOrder(db, { ...orderOptions, input, actor: user, verifiedRetailCheckout: true });
      return { order, user };
    });
    if (req.user?.id !== user.id) startSession(db, req, res, config, user.id);
    res.status(201).json({ order, user });
  });
  router.get('/orders', requireRoles(), (req, res) => {
    const rows = all<{ id: number }>(db, 'SELECT id FROM orders WHERE customer_id = ? ORDER BY id DESC LIMIT 100', req.user!.id);
    res.json(rows.map((row) => getOrder(db, row.id)));
  });
  router.post('/orders/track', (req, res) => {
    const input = z.object({ code: z.string().trim().toUpperCase().regex(/^CS-[0-9A-F]{20}$/), phone }).parse(req.body);
    const row = one<{ id: number }>(db, 'SELECT id FROM orders WHERE code = ? AND phone = ?', input.code, input.phone);
    if (!row) throw new HttpError(404, 'No order matches these details.');
    const { customer, address, ...order } = getOrder(db, row.id);
    void customer;
    void address;
    res.json(order);
  });
  router.post('/admin/orders/:id/status', requireRoles('admin', 'orders'), (req, res) => {
    res.json(transitionOrder(db, id.parse(req.params.id), transitionInput.parse(req.body), req.user!));
  });
  router.post('/admin/orders/:id/payments', requireRoles('admin', 'finance'), (req, res) => {
    res.json(recordPayment(db, id.parse(req.params.id), paymentInput.parse(req.body), req.get('Idempotency-Key'), req.user!));
  });
  router.post('/admin/orders/:id/returns', requireRoles('admin', 'orders'), (req, res) => {
    res.status(201).json(recordReturn(db, id.parse(req.params.id), returnInput.parse(req.body), req.get('Idempotency-Key'), req.user!, config));
  });
  return router;
}
