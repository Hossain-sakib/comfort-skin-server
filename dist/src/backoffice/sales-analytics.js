import { Router } from 'express';
import { z } from 'zod';
import { requireRoles } from "../auth/auth.js";
import { all } from "../db.js";
const dayMs = 86_400_000;
// Asia/Dhaka observes UTC+06:00 throughout the current reporting periods.
const dhakaOffsetMs = 6 * 3_600_000;
const periodInput = z.enum(['7', '30', '90']).default('30').transform(value => Number(value));
function sqlTimestamp(ms) {
    return new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
}
export function salesAnalytics(db, days, now = new Date()) {
    const today = new Date(now.getTime() + dhakaOffsetMs).toISOString().slice(0, 10);
    const todayMidnight = Date.parse(`${today}T00:00:00Z`);
    const firstMidnight = todayMidnight - (days - 1) * dayMs;
    const start = sqlTimestamp(firstMidnight - dhakaOffsetMs);
    const end = sqlTimestamp(todayMidnight + dayMs - dhakaOffsetMs);
    const rows = new Map();
    for (let index = 0; index < days; index++) {
        const date = new Date(firstMidnight + index * dayMs).toISOString().slice(0, 10);
        rows.set(date, { date, orders: 0, bookedSales: 0, collected: 0, refunds: 0, netCollected: 0 });
    }
    const orders = all(db, `SELECT
    date(created_at, '+06:00') AS date, COUNT(*) AS orders, SUM(total) AS booked_sales
    FROM orders
    WHERE datetime(created_at) >= ? AND datetime(created_at) < ?
      AND status NOT IN ('cancelled', 'expired', 'returned')
    GROUP BY date`, start, end);
    for (const order of orders) {
        const row = rows.get(order.date);
        if (row) {
            row.orders = order.orders;
            row.bookedSales = order.booked_sales;
        }
    }
    const payments = all(db, `SELECT
    date(created_at, '+06:00') AS date,
    SUM(CASE WHEN kind = 'collect' THEN amount ELSE 0 END) AS collected,
    SUM(CASE WHEN kind = 'refund' THEN amount ELSE 0 END) AS refunds
    FROM payment_events
    WHERE datetime(created_at) >= ? AND datetime(created_at) < ?
    GROUP BY date`, start, end);
    for (const payment of payments) {
        const row = rows.get(payment.date);
        if (row) {
            row.collected = payment.collected;
            row.refunds = payment.refunds;
            row.netCollected = payment.collected - payment.refunds;
        }
    }
    return { days, rows: Array.from(rows.values()) };
}
export function createSalesAnalyticsRouter(db) {
    const router = Router();
    router.get('/admin/analytics/sales', requireRoles('admin', 'finance', 'orders'), (req, res) => {
        const days = periodInput.parse(req.query.days);
        res.json(salesAnalytics(db, days));
    });
    return router;
}
