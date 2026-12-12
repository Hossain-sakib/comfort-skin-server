import { createHash } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { requireRoles } from "../auth/auth.js";
import { dateTime, id, money, optionalText, parsePatch, quantity, record, requestKey, rowJson, shortText, uniqueVariants } from "../backoffice/backoffice-utils.js";
import { expireReservations, getOrder, placeOrder } from "./orders.js";
import { getConfig } from "../config.js";
import { audit, HttpError, run, transaction } from "../db.js";
const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
const phone = z.string().trim().max(30).transform(raw => {
    const number = raw.replace(/[ .()-]/g, '');
    if (number.startsWith('0'))
        return '+88' + number;
    if (number.startsWith('+'))
        return number;
    return '+' + number;
}).pipe(z.string().regex(/^\+8801[3-9]\d{8}$/, 'Enter a valid Bangladesh mobile number.'));
const businessInput = z.object({
    businessName: shortText, contactName: shortText, email, phone,
    address: z.string().trim().min(1).max(500), taxId: z.string().trim().max(80).default(''),
});
const applicationDecision = z.object({
    status: z.enum(['approved', 'rejected']),
    priceListId: id.optional(),
    decisionNote: optionalText,
});
const priceInput = z.object({
    name: shortText,
    minimumQuantity: quantity,
    active: z.boolean().default(true),
    prices: z.array(z.object({ variantId: id, minimumQuantity: quantity, unitPrice: money.refine(value => value > 0) })).min(1).max(1_000),
});
const bounded = z.string().trim().min(1).max(120);
const addressInput = z.object({
    line1: bounded, line2: bounded.optional(), area: bounded, city: bounded, district: bounded, postalCode: bounded.optional(), division: bounded.optional(),
});
const contactInput = z.object({ name: bounded, email: email.optional(), phone });
const itemsInput = z.array(z.object({ variantId: id, quantity })).min(1).max(100);
const checkoutBase = z.object({ items: itemsInput, paymentMethod: z.enum(['cod', 'manual']).default('manual') });
const checkoutNested = checkoutBase.extend({ customer: contactInput, address: addressInput });
const checkoutFlat = checkoutBase.extend({
    address: contactInput.extend({ street: bounded, line2: bounded.optional(), area: bounded, district: bounded, division: bounded, postalCode: bounded.optional() }),
}).transform(data => ({
    items: data.items, paymentMethod: data.paymentMethod,
    customer: { name: data.address.name, email: data.address.email, phone: data.address.phone },
    address: { line1: data.address.street, line2: data.address.line2, area: data.address.area, city: data.address.district,
        district: data.address.district, division: data.address.division, postalCode: data.address.postalCode },
}));
const checkoutInput = z.union([checkoutNested, checkoutFlat]);
const quoteInput = z.object({ note: optionalText, expiresAt: dateTime.optional() });
function application(db, userId) {
    return db.prepare(`
    SELECT a.*, p.name AS price_list_name, p.active AS price_list_active
    FROM wholesale_applications a LEFT JOIN wholesale_price_lists p ON p.id = a.price_list_id WHERE a.user_id = ?
  `).get(userId);
}
function approvedList(db, userId) {
    const profile = application(db, userId);
    if (profile?.status !== 'approved' || !profile.price_list_active) {
        throw new HttpError(403, 'An approved wholesale account with an active price list is required');
    }
    return record(db, 'wholesale_price_lists', Number(profile.price_list_id));
}
function getPricing(db, list, items, includeDemoProducts) {
    const minimum = Number(list.minimum_quantity);
    if (items.reduce((sum, item) => sum + item.quantity, 0) < minimum) {
        throw new HttpError(400, `Wholesale orders require at least ${minimum} units`);
    }
    const match = db.prepare(`
    SELECT wp.unit_price FROM wholesale_prices wp
    JOIN variants v ON v.id = wp.variant_id JOIN products p ON p.id = v.product_id JOIN categories c ON c.id = p.category_id
    WHERE wp.price_list_id = ? AND wp.variant_id = ? AND wp.minimum_quantity <= ?
    AND v.active = 1 AND p.active = 1 AND c.active = 1 AND (p.demo = 0 OR ? = 1)
    ORDER BY wp.minimum_quantity DESC LIMIT 1
  `);
    return items.map(item => {
        const price = match.get(Number(list.id), item.variantId, item.quantity, Number(includeDemoProducts));
        if (!price)
            throw new HttpError(400, 'A selected SKU is ineligible or below its minimum quantity');
        return { variantId: item.variantId, unitPrice: Number(price.unit_price) };
    });
}
function parseCheckout(db, body, buyer) {
    const input = checkoutInput.parse(body);
    uniqueVariants(input.items);
    input.items.sort((a, b) => a.variantId - b.variantId);
    let contactEmail = buyer.email;
    if (!contactEmail) {
        const profile = application(db, buyer.id);
        if (profile?.status !== 'approved' || typeof profile.email !== 'string') {
            throw new HttpError(409, 'An approved business email is required for this order');
        }
        contactEmail = profile.email;
    }
    return { ...input, customer: { ...input.customer, email: contactEmail } };
}
function requested(db, row) {
    return {
        id: Number(row.id), userId: Number(row.user_id), status: String(row.status),
        input: JSON.parse(String(row.input_json)),
        quote: row.quote_json ? JSON.parse(String(row.quote_json)) : null,
        quoteNote: row.quote_note, quoteExpiresAt: row.quote_expires_at, createdAt: row.created_at,
        orderId: row.order_id,
        order: row.order_id ? getOrder(db, Number(row.order_id)) : null,
    };
}
export function createWholesaleRouter(db, settings = getConfig()) {
    const router = Router();
    const includeDemoProducts = settings.environment !== 'production';
    const buyerAccount = requireRoles('customer');
    const orderTeam = requireRoles('admin', 'orders');
    const wholesaleReaders = requireRoles('admin', 'orders', 'finance');
    router.get('/wholesale/profile', buyerAccount, (req, res) => {
        const profile = application(db, req.user.id);
        res.json(profile ? rowJson(profile) : null);
    });
    router.post('/wholesale/applications', buyerAccount, (req, res) => {
        const input = businessInput.parse(req.body);
        const userId = req.user.id;
        res.status(201).json(transaction(db, () => {
            const existing = application(db, userId);
            if (existing?.status === 'approved')
                throw new HttpError(409, 'An approved profile already exists');
            run(db, `INSERT INTO wholesale_applications (user_id, business_name, contact_name, email, phone, address, tax_id)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET business_name = excluded.business_name, contact_name = excluded.contact_name,
        email = excluded.email, phone = excluded.phone, address = excluded.address, tax_id = excluded.tax_id,
        status = 'pending', price_list_id = NULL, decision_note = '', decided_at = NULL`, userId, input.businessName, input.contactName, input.email, input.phone, input.address, input.taxId);
            const saved = application(db, userId);
            audit(db, { actorId: userId, action: 'apply', entity: 'wholesale_application', entityId: Number(saved.id) });
            return rowJson(saved);
        }));
    });
    router.get(['/wholesale/catalog', '/wholesale/prices'], buyerAccount, (req, res) => {
        const list = approvedList(db, req.user.id);
        expireReservations(db);
        const listId = Number(list.id);
        const rows = db.prepare(`
      SELECT v.id AS variant_id, v.sku, p.name AS product_name, v.color, v.size, v.pack_size,
        COALESCE((SELECT SUM(s.on_hand - s.reserved) FROM stock s JOIN locations l ON l.id = s.location_id WHERE s.variant_id = v.id AND l.active = 1), 0) AS available
      FROM variants v JOIN products p ON p.id = v.product_id JOIN categories c ON c.id = p.category_id
      WHERE v.active = 1 AND p.active = 1 AND c.active = 1 AND (p.demo = 0 OR ? = 1) AND EXISTS (
        SELECT 1 FROM wholesale_prices wp WHERE wp.price_list_id = ? AND wp.variant_id = v.id
      )
      ORDER BY p.name, v.color, v.size, v.pack_size
    `).all(Number(includeDemoProducts), listId);
        const prices = db.prepare('SELECT minimum_quantity, unit_price FROM wholesale_prices WHERE price_list_id = ? AND variant_id = ? ORDER BY minimum_quantity');
        res.set('Cache-Control', 'private, no-store').json({
            minimumQuantity: Number(list.minimum_quantity),
            items: rows.map(row => {
                const breaks = prices.all(listId, Number(row.variant_id)).map(rowJson);
                return { ...rowJson(row), breaks };
            }),
        });
    });
    router.get('/wholesale/orders', buyerAccount, (req, res) => {
        approvedList(db, req.user.id);
        res.set('Cache-Control', 'private, no-store').json(db.prepare(`
      SELECT id FROM orders WHERE channel = 'wholesale' AND customer_id = ? ORDER BY id DESC LIMIT 100
    `).all(req.user.id).map(row => getOrder(db, Number(row.id))));
    });
    router.get('/wholesale/orders/:id/invoice', buyerAccount, (req, res) => {
        approvedList(db, req.user.id);
        const order = getOrder(db, id.parse(req.params.id));
        if (order.channel !== 'wholesale' || order.customer.id !== req.user.id)
            throw new HttpError(404, 'Order not found');
        res.set('Cache-Control', 'private, no-store').json({ ...order, invoiceNumber: order.code, currency: 'BDT' });
    });
    router.post('/wholesale/orders', buyerAccount, (req, res) => {
        const actor = req.user;
        const key = requestKey(req);
        expireReservations(db);
        const order = transaction(db, () => {
            const list = approvedList(db, actor.id);
            const input = parseCheckout(db, req.body, actor);
            const inputJson = JSON.stringify(input);
            const prior = db.prepare('SELECT input_json, order_id FROM wholesale_order_retries WHERE user_id = ? AND request_key = ?').get(actor.id, key);
            if (prior) {
                if (prior.input_json !== inputJson)
                    throw new HttpError(409, 'Idempotency key is already used for a different order');
                return getOrder(db, Number(prior.order_id));
            }
            const priceLines = getPricing(db, list, input.items, includeDemoProducts);
            const created = placeOrder(db, { input, actor, channel: 'wholesale', priceLines, idempotencyKey: `direct:${createHash('sha256').update(key).digest('hex')}`, settings });
            run(db, 'INSERT INTO wholesale_order_retries VALUES (?, ?, ?, ?)', actor.id, key, inputJson, created.id);
            return created;
        });
        res.status(201).json(order);
    });
    router.get('/wholesale/requests', buyerAccount, (req, res) => {
        approvedList(db, req.user.id);
        res.set('Cache-Control', 'private, no-store').json(db.prepare('SELECT * FROM wholesale_requests WHERE user_id = ? ORDER BY id DESC LIMIT 100')
            .all(req.user.id).map(row => requested(db, row)));
    });
    router.post('/wholesale/requests', buyerAccount, (req, res) => {
        const actorId = req.user.id;
        const key = req.get('Idempotency-Key') ? requestKey(req) : null;
        res.status(201).json(transaction(db, () => {
            const list = approvedList(db, actorId);
            const input = parseCheckout(db, req.body, req.user);
            const inputJson = JSON.stringify(input);
            const prior = key === null ? undefined : db.prepare('SELECT * FROM wholesale_requests WHERE user_id = ? AND request_key = ?').get(actorId, key);
            if (prior) {
                if (prior.input_json !== inputJson)
                    throw new HttpError(409, 'Idempotency key is already used for a different request');
                return requested(db, prior);
            }
            getPricing(db, list, input.items, includeDemoProducts);
            const requestId = Number(run(db, 'INSERT INTO wholesale_requests (user_id, input_json, request_key) VALUES (?, ?, ?)', actorId, inputJson, key).lastInsertRowid);
            audit(db, { actorId, action: 'request_quote', entity: 'wholesale_request', entityId: requestId });
            return requested(db, record(db, 'wholesale_requests', requestId));
        }));
    });
    router.get('/admin/wholesale-applications', wholesaleReaders, (_req, res) => {
        res.json(db.prepare(`SELECT a.*, p.name AS price_list_name FROM wholesale_applications a
      LEFT JOIN wholesale_price_lists p ON p.id = a.price_list_id ORDER BY a.id DESC`).all().map(rowJson));
    });
    router.patch('/admin/wholesale-applications/:id', orderTeam, (req, res) => {
        const applicationId = id.parse(req.params.id);
        const data = applicationDecision.parse(req.body);
        res.json(transaction(db, () => {
            const original = record(db, 'wholesale_applications', applicationId);
            const priceListId = data.status === 'approved' ? data.priceListId ?? original.price_list_id ?? null : null;
            if (data.status === 'approved' && (!priceListId || !record(db, 'wholesale_price_lists', Number(priceListId)).active)) {
                throw new HttpError(400, 'Select an active price list for an approved application');
            }
            run(db, 'UPDATE wholesale_applications SET status = ?, price_list_id = ?, decision_note = ?, decided_at = ? WHERE id = ?', data.status, priceListId, data.decisionNote, new Date().toISOString(), applicationId);
            audit(db, { actorId: req.user.id, action: data.status, entity: 'wholesale_application', entityId: applicationId, details: { priceListId } });
            return rowJson(record(db, 'wholesale_applications', applicationId));
        }));
    });
    function priceList(row) {
        return {
            ...rowJson(row),
            prices: db.prepare(`SELECT wp.variant_id, wp.minimum_quantity, wp.unit_price, v.sku FROM wholesale_prices wp
        JOIN variants v ON v.id = wp.variant_id WHERE wp.price_list_id = ? ORDER BY v.sku, wp.minimum_quantity`)
                .all(Number(row.id)).map(rowJson),
        };
    }
    function savePrices(values, actorId, listId) {
        const data = priceInput.parse(values);
        const keys = data.prices.map(price => `${price.variantId}:${price.minimumQuantity}`);
        if (new Set(keys).size !== keys.length)
            throw new HttpError(400, 'Each SKU and quantity break must be unique');
        return transaction(db, () => {
            if (listId) {
                run(db, 'UPDATE wholesale_price_lists SET name = ?, minimum_quantity = ?, active = ? WHERE id = ?', data.name, data.minimumQuantity, Number(data.active), listId);
                run(db, 'DELETE FROM wholesale_prices WHERE price_list_id = ?', listId);
            }
            else {
                listId = Number(run(db, 'INSERT INTO wholesale_price_lists (name, minimum_quantity, active) VALUES (?, ?, ?)', data.name, data.minimumQuantity, Number(data.active)).lastInsertRowid);
            }
            for (const price of data.prices) {
                run(db, 'INSERT INTO wholesale_prices (price_list_id, variant_id, minimum_quantity, unit_price) VALUES (?, ?, ?, ?)', listId, price.variantId, price.minimumQuantity, price.unitPrice);
            }
            audit(db, { actorId, action: 'wholesale_prices_update', entity: 'wholesale_price_list', entityId: listId, details: data });
            return priceList(record(db, 'wholesale_price_lists', listId));
        });
    }
    router.get('/admin/wholesale-price-lists', wholesaleReaders, (_req, res) => {
        res.json(db.prepare('SELECT * FROM wholesale_price_lists ORDER BY id DESC').all().map(priceList));
    });
    router.post('/admin/wholesale-price-lists', orderTeam, (req, res) => {
        res.status(201).json(savePrices(priceInput.parse(req.body), req.user.id));
    });
    router.patch('/admin/wholesale-price-lists/:id', orderTeam, (req, res) => {
        const listId = id.parse(req.params.id);
        const current = record(db, 'wholesale_price_lists', listId);
        const prices = db.prepare('SELECT variant_id, minimum_quantity, unit_price FROM wholesale_prices WHERE price_list_id = ?').all(listId)
            .map(row => ({ variantId: Number(row.variant_id), minimumQuantity: Number(row.minimum_quantity), unitPrice: Number(row.unit_price) }));
        res.json(savePrices({
            name: String(current.name), active: Boolean(current.active), minimumQuantity: Number(current.minimum_quantity), prices,
            ...parsePatch(priceInput, req.body),
        }, req.user.id, listId));
    });
    router.get('/admin/wholesale-requests', wholesaleReaders, (_req, res) => {
        res.json(db.prepare('SELECT * FROM wholesale_requests ORDER BY id DESC LIMIT 500').all().map(row => requested(db, row)));
    });
    router.post('/admin/wholesale-requests/:id/quote', orderTeam, (req, res) => {
        const requestId = id.parse(req.params.id);
        const input = quoteInput.parse(req.body);
        const expires = input.expiresAt ?? new Date(Date.now() + 7 * 86_400_000).toISOString();
        if (expires <= new Date().toISOString())
            throw new HttpError(400, 'Quote expiration must be in the future');
        res.json(transaction(db, () => {
            const row = record(db, 'wholesale_requests', requestId);
            if (row.status === 'ordered')
                throw new HttpError(409, 'A converted request cannot be quoted');
            const list = approvedList(db, Number(row.user_id));
            const checkout = JSON.parse(String(row.input_json));
            const prices = getPricing(db, list, checkout.items, includeDemoProducts);
            const byVariant = new Map(prices.map(price => [price.variantId, price.unitPrice]));
            const subtotal = checkout.items.reduce((sum, item) => sum + item.quantity * byVariant.get(item.variantId), 0);
            const shipping = settings.shippingFee;
            if (!Number.isSafeInteger(subtotal + shipping))
                throw new HttpError(400, 'Quote value is outside the supported range');
            const quote = { prices, subtotal, shipping, total: subtotal + shipping };
            run(db, `UPDATE wholesale_requests SET status = 'quoted', quote_json = ?, quote_note = ?, quote_expires_at = ? WHERE id = ?`, JSON.stringify(quote), input.note, expires, requestId);
            audit(db, { actorId: req.user.id, action: 'quote', entity: 'wholesale_request', entityId: requestId, details: quote });
            return requested(db, record(db, 'wholesale_requests', requestId));
        }));
    });
    router.post('/admin/wholesale-requests/:id/convert', orderTeam, (req, res) => {
        const requestId = id.parse(req.params.id);
        expireReservations(db);
        res.json(transaction(db, () => {
            const row = record(db, 'wholesale_requests', requestId);
            if (row.order_id)
                return requested(db, row);
            const buyerId = Number(row.user_id);
            const list = approvedList(db, buyerId);
            const user = record(db, 'users', buyerId);
            if (!user.active || user.role !== 'customer')
                throw new HttpError(409, 'The buyer account is inactive or unavailable');
            const actor = { id: buyerId, name: String(user.name), email: typeof user.email === 'string' ? user.email : null, role: 'customer' };
            const input = JSON.parse(String(row.input_json));
            const quote = row.quote_json ? JSON.parse(String(row.quote_json)) : null;
            if (quote && String(row.quote_expires_at) <= new Date().toISOString())
                throw new HttpError(409, 'Issue a new quote before converting this expired request');
            const priceLines = quote?.prices ?? getPricing(db, list, input.items, includeDemoProducts);
            const order = placeOrder(db, {
                input, actor, channel: 'wholesale', priceLines, idempotencyKey: `quote-convert:${requestId}`,
                settings: quote ? { ...settings, shippingFee: quote.shipping } : settings,
            });
            run(db, "UPDATE wholesale_requests SET status = 'ordered', order_id = ? WHERE id = ?", order.id, requestId);
            audit(db, { actorId: req.user.id, action: 'convert', entity: 'wholesale_request', entityId: requestId, details: { orderId: order.id } });
            return requested(db, record(db, 'wholesale_requests', requestId));
        }));
    });
    return router;
}
