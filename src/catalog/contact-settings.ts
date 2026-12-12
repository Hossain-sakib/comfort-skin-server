import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { z } from 'zod';
import { requireRoles } from '../auth/auth.ts';
import { audit, run, transaction } from '../db.ts';

const defaultMessage = 'Hello Comfort Skin, I’d like a wholesale quote. Please share available brands, sizes, minimum quantities and pricing.';

export function wholesaleContactMessage(db: DatabaseSync) {
  const row = db.prepare('SELECT message FROM wholesale_contact_message WHERE id = 1').get();
  return typeof row?.message === 'string' ? row.message : defaultMessage;
}

export function createContactSettingsRouter(db: DatabaseSync) {
  const router = Router();
  const administrator = requireRoles('admin');
  router.get('/admin/wholesale-contact', administrator, (_req, res) => {
    res.json({ message: wholesaleContactMessage(db) });
  });
  router.put('/admin/wholesale-contact', administrator, (req, res) => {
    const { message } = z.object({ message: z.string().trim().min(1).max(800) }).parse(req.body);
    transaction(db, () => {
      run(db, 'INSERT INTO wholesale_contact_message (id, message) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET message = excluded.message', message);
      audit(db, { actorId: req.user!.id, action: 'update', entity: 'wholesale_contact_message', entityId: 1 });
    });
    res.json({ message });
  });
  return router;
}
