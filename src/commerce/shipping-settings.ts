import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { z } from 'zod';
import { requireRoles } from '../auth/auth.ts';
import { all, audit, HttpError, run, transaction } from '../db.ts';

export const shippingMethodId = z.number().safe().int().positive();
const coverage = z.enum(['all', 'dhaka', 'outside_dhaka']);
const shippingMethodInput = z.object({
  name: z.string().trim().min(1).max(64),
  fee: z.number().safe().int().min(0).max(1_000_000),
  active: z.boolean(),
  coverage: coverage.optional(),
});

export function shippingMethods(db: DatabaseSync, defaultFee: number, activeOnly = true) {
  return all<{ id: number; name: string; fee: number; active: number; coverage: z.infer<typeof coverage> }>(db, `
    SELECT id, name, COALESCE(fee, ?) AS fee, active, coverage
    FROM shipping_methods WHERE (? = 0 OR active = 1) ORDER BY id
  `, defaultFee, Number(activeOnly)).map(method => ({ ...method, active: Boolean(method.active) }));
}

export function checkoutShippingMethod(db: DatabaseSync, defaultFee: number, id?: number, district?: string) {
  const area = district ? (district.toLowerCase() === 'dhaka' ? 'dhaka' : 'outside_dhaka') : undefined;
  const methods = shippingMethods(db, defaultFee).filter(method => method.coverage === 'all' || method.coverage === area);
  const method = id === undefined ? methods[0] : methods.find(entry => entry.id === id);
  if (!method) throw new HttpError(409, 'No delivery method is available for the selected district. Choose another delivery option.');
  return method;
}

export function createShippingSettingsRouter(db: DatabaseSync, defaultFee: number) {
  const router = Router();
  const administrator = requireRoles('admin');

  router.get('/admin/shipping-methods', administrator, (_req, res) => {
    res.json(shippingMethods(db, defaultFee, false));
  });

  router.put('/admin/shipping-methods/:id', administrator, (req, res) => {
    const input = shippingMethodInput.parse(req.body);
    const id = req.params.id === 'new' ? undefined : z.coerce.number().pipe(shippingMethodId).parse(req.params.id);
    const result = transaction(db, () => {
      const saved = id === undefined
        ? run(db, 'INSERT INTO shipping_methods (name, fee, active, coverage) VALUES (?, ?, ?, ?)', input.name, input.fee, Number(input.active), input.coverage ?? 'all')
        : run(db, 'UPDATE shipping_methods SET name = ?, fee = ?, active = ?, coverage = COALESCE(?, coverage) WHERE id = ?', input.name, input.fee, Number(input.active), input.coverage ?? null, id);
      if (!saved.changes) throw new HttpError(404, 'Delivery method not found.');
      const savedId = id ?? Number(saved.lastInsertRowid);
      audit(db, { actorId: req.user!.id, action: id === undefined ? 'create' : 'update', entity: 'shipping_method', entityId: savedId, details: input });
      return shippingMethods(db, defaultFee, false).find(method => method.id === savedId);
    });
    res.json(result);
  });

  return router;
}
