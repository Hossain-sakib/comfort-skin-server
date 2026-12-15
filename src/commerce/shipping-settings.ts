import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { z } from 'zod';
import { requireRoles } from '../auth/auth.ts';
import { all, audit, HttpError, run, transaction } from '../db.ts';

export const shippingMethodId = z.number().safe().int().positive();
const shippingMethodInput = z.object({
  name: z.string().trim().min(1).max(64),
  fee: z.number().safe().int().min(0).max(1_000_000),
  active: z.boolean(),
});

export function shippingMethods(db: DatabaseSync, defaultFee: number, activeOnly = true) {
  return all<{ id: number; name: string; fee: number; active: number }>(db, `
    SELECT id, name, COALESCE(fee, ?) AS fee, active
    FROM shipping_methods WHERE (? = 0 OR active = 1) ORDER BY id
  `, defaultFee, Number(activeOnly)).map(method => ({ ...method, active: Boolean(method.active) }));
}

export function checkoutShippingMethod(db: DatabaseSync, defaultFee: number, id?: number) {
  const methods = shippingMethods(db, defaultFee);
  const method = id === undefined ? methods[0] : methods.find(entry => entry.id === id);
  if (!method) throw new HttpError(409, 'No matching delivery method is available. Refresh checkout to see delivery options.');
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
        ? run(db, 'INSERT INTO shipping_methods (name, fee, active) VALUES (?, ?, ?)', input.name, input.fee, Number(input.active))
        : run(db, 'UPDATE shipping_methods SET name = ?, fee = ?, active = ? WHERE id = ?', input.name, input.fee, Number(input.active), id);
      if (!saved.changes) throw new HttpError(404, 'Delivery method not found.');
      const savedId = id ?? Number(saved.lastInsertRowid);
      audit(db, { actorId: req.user!.id, action: id === undefined ? 'create' : 'update', entity: 'shipping_method', entityId: savedId, details: input });
      return { id: savedId, ...input };
    });
    res.json(result);
  });

  return router;
}
