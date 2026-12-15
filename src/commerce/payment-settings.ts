import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { z } from 'zod';
import { requireRoles } from '../auth/auth.ts';
import { all, audit, run, transaction } from '../db.ts';

export const manualPaymentProvider = z.enum(['bkash', 'nagad', 'rocket', 'upay', 'tap', 'surecash', 'ok-wallet', 'bank-transfer']);
const paymentOption = z.object({
  provider: manualPaymentProvider,
  accountType: z.enum(['personal', 'merchant']),
  recipient: z.string().trim().min(4).max(120),
  instructions: z.string().trim().max(400).default(''),
  active: z.boolean(),
});

export type ManualPaymentOption = z.infer<typeof paymentOption>;

export function manualPaymentOptions(db: DatabaseSync, activeOnly = true) {
  return all<Omit<ManualPaymentOption, 'active'> & { active: number }>(db, `
    SELECT provider, account_type AS accountType, recipient, instructions, active
    FROM manual_payment_settings
    WHERE (? = 0 OR active = 1) ORDER BY provider
  `, Number(activeOnly)).map(option => ({ ...option, active: Boolean(option.active) }));
}

export function createPaymentSettingsRouter(db: DatabaseSync) {
  const router = Router();
  const administrator = requireRoles('admin');

  router.get('/admin/payment-methods', administrator, (_req, res) => {
    res.json(manualPaymentOptions(db, false));
  });

  router.put('/admin/payment-methods/:provider', administrator, (req, res) => {
    const option = paymentOption.parse({ ...req.body, provider: req.params.provider });
    transaction(db, () => {
      run(db, `INSERT INTO manual_payment_settings (provider, account_type, recipient, instructions, active)
        VALUES (?, ?, ?, ?, ?) ON CONFLICT(provider) DO UPDATE SET account_type = excluded.account_type,
        recipient = excluded.recipient, instructions = excluded.instructions, active = excluded.active`,
        option.provider, option.accountType, option.recipient, option.instructions, Number(option.active));
      audit(db, { actorId: req.user!.id, action: 'update', entity: 'manual_payment_settings', entityId: option.provider, details: { provider: option.provider, active: option.active } });
    });
    res.json(option);
  });

  return router;
}
