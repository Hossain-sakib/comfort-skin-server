import type { DatabaseSync } from 'node:sqlite';
import { all, audit, HttpError, one, run, transaction } from '../db.ts';

interface StockBalance {
  on_hand: number;
  reserved: number;
}

export function changeStock(db: DatabaseSync, entry: {
  variantId: number;
  locationId: number;
  onHandDelta: number;
  reservedDelta: number;
  reason: string;
  actorId?: number | null;
  orderId?: number | null;
}) {
  const { variantId, locationId, onHandDelta, reservedDelta, reason, actorId, orderId } = entry;
  if (!Number.isSafeInteger(onHandDelta) || !Number.isSafeInteger(reservedDelta) || !(onHandDelta || reservedDelta)) {
    throw new HttpError(400, 'Enter a valid stock change.');
  }
  return transaction(db, () => {
    if (!one(db, 'SELECT 1 FROM locations WHERE id = ?', locationId) || !one(db, 'SELECT 1 FROM variants WHERE id = ?', variantId)) {
      throw new HttpError(404, 'Stock location or variant was not found.');
    }
    run(db, 'INSERT OR IGNORE INTO stock (variant_id, location_id) VALUES (?, ?)', variantId, locationId);
    const current = one<StockBalance>(db, `UPDATE stock SET on_hand = on_hand + ?, reserved = reserved + ?
      WHERE variant_id = ? AND location_id = ? AND on_hand + ? >= reserved + ? AND reserved + ? >= 0
      RETURNING on_hand, reserved`, onHandDelta, reservedDelta, variantId, locationId, onHandDelta, reservedDelta, reservedDelta);
    if (!current) throw new HttpError(409, 'This change would leave stock below the quantity already reserved.');
    const movement = run(db, `INSERT INTO stock_movements
      (variant_id, location_id, order_id, actor_id, reason, on_hand_delta, reserved_delta, on_hand_after, reserved_after)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    variantId, locationId, orderId ?? null, actorId ?? null, reason, onHandDelta, reservedDelta, current.on_hand, current.reserved);
    audit(db, { actorId, action: reason, entity: 'stock_movement', entityId: Number(movement.lastInsertRowid),
      details: { variantId, locationId, orderId, onHandDelta, reservedDelta } });
    return { onHand: current.on_hand, reserved: current.reserved, available: current.on_hand - current.reserved };
  });
}

export function reserveLine(db: DatabaseSync, line: { orderId: number; lineId: number; variantId: number; quantity: number; actorId?: number }) {
  const locations = all<{ location_id: number; available: number }>(db, `SELECT s.location_id, s.on_hand - s.reserved AS available
    FROM stock s JOIN locations l ON l.id = s.location_id
    WHERE s.variant_id = ? AND l.active = 1 AND s.on_hand > s.reserved
    ORDER BY available DESC, s.location_id`, line.variantId);
  if (locations.reduce((sum, row) => sum + row.available, 0) < line.quantity) {
    throw new HttpError(409, 'One or more selected sizes are no longer available in that quantity.');
  }
  let remaining = line.quantity;
  for (const location of locations) {
    const quantity = Math.min(remaining, location.available);
    changeStock(db, { ...line, locationId: location.location_id, onHandDelta: 0, reservedDelta: quantity, reason: 'order_reserved' });
    run(db, 'INSERT INTO order_allocations (line_id, location_id, quantity) VALUES (?, ?, ?)', line.lineId, location.location_id, quantity);
    remaining -= quantity;
    if (!remaining) break;
  }
}

export function finishReservation(db: DatabaseSync, orderId: number, mode: 'released' | 'issued', reason: string, actorId?: number) {
  const allocations = all<{ line_id: number; location_id: number; variant_id: number; quantity: number }>(db,
    `SELECT a.line_id, a.location_id, l.variant_id, a.quantity FROM order_allocations a
      JOIN order_lines l ON l.id = a.line_id WHERE l.order_id = ? AND a.state = 'reserved'`, orderId);
  for (const allocation of allocations) {
    changeStock(db, {
      variantId: allocation.variant_id, locationId: allocation.location_id, orderId, actorId,
      onHandDelta: mode === 'issued' ? -allocation.quantity : 0, reservedDelta: -allocation.quantity, reason,
    });
    run(db, 'UPDATE order_allocations SET state = ? WHERE line_id = ? AND location_id = ?', mode, allocation.line_id, allocation.location_id);
  }
}

export function expireReservations(db: DatabaseSync, now = Date.now()) {
  return transaction(db, () => {
    // Processing is staff-accepted fulfillment. Paid orders stay reserved for staff.
    const orders = all<{ id: number }>(db, `SELECT id FROM orders
      WHERE status = 'placed' AND payment_status = 'pending' AND expires_at <= ?`, now);
    for (const order of orders) {
      finishReservation(db, order.id, 'released', 'order_expired');
      run(db, `UPDATE orders SET status = 'expired', updated_at = CURRENT_TIMESTAMP WHERE id = ?`, order.id);
      audit(db, { action: 'expire_order', entity: 'order', entityId: order.id });
    }
    return orders.length;
  });
}
