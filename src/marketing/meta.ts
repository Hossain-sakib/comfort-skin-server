import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { z } from 'zod';
import { requireRoles } from '../auth/auth.ts';
import { audit, run, transaction } from '../db.ts';

const settingsSchema = z.object({ pixelId: z.string().trim().regex(/^(?:[0-9]{5,30})?$/), enabled: z.boolean() })
  .refine(({ pixelId, enabled }) => !enabled || Boolean(pixelId), { message: 'Enter a Meta Pixel ID before enabling tracking.', path: ['pixelId'] });

export function createMetaRouter(db: DatabaseSync) {
  const router = Router();
  const administrator = requireRoles('admin');

  function settings() {
    const row = db.prepare('SELECT pixel_id, enabled FROM meta_marketing WHERE id = 1').get();
    return { pixelId: typeof row?.pixel_id === 'string' ? row.pixel_id : '', enabled: row?.enabled === 1 };
  }

  router.get('/marketing/meta', (_req, res) => {
    const current = settings();
    res.set('Cache-Control', 'no-store').json({ pixelId: current.enabled ? current.pixelId : '' });
  });
  router.get('/admin/marketing/meta', administrator, (_req, res) => res.json(settings()));
  router.put('/admin/marketing/meta', administrator, (req, res) => {
    const { pixelId, enabled } = settingsSchema.parse(req.body);
    transaction(db, () => {
      run(db, 'INSERT INTO meta_marketing (id, pixel_id, enabled) VALUES (1, ?, ?) ON CONFLICT (id) DO UPDATE SET pixel_id = excluded.pixel_id, enabled = excluded.enabled', pixelId, Number(enabled));
      audit(db, { actorId: req.user!.id, action: 'update', entity: 'meta_marketing', entityId: 1, details: { enabled } });
    });
    res.json(settings());
  });
  return router;
}
