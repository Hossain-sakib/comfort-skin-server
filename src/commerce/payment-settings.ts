import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { z } from 'zod';
import { requireRoles } from '../auth/auth.ts';
import { all, audit, HttpError, one, run, transaction } from '../db.ts';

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

export function cashOnDeliveryEnabled(db: DatabaseSync) {
  return one<{ cod_enabled: number }>(db, 'SELECT cod_enabled FROM checkout_payment_preferences WHERE id = 1')?.cod_enabled === 1;
}

export function createPaymentSettingsRouter(db: DatabaseSync) {
  const router = Router();
  const administrator = requireRoles('admin');

  router.get('/admin/checkout-payment/cash-on-delivery', administrator, (_req, res) => {
    res.json({ enabled: cashOnDeliveryEnabled(db) });
  });

  router.patch('/admin/checkout-payment/cash-on-delivery', administrator, (req, res) => {
    const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
    transaction(db, () => {
      run(db, `INSERT INTO checkout_payment_preferences (id, cod_enabled) VALUES (1, ?)
        ON CONFLICT(id) DO UPDATE SET cod_enabled = excluded.cod_enabled`, Number(enabled));
      audit(db, { actorId: req.user!.id, action: enabled ? 'enable' : 'disable', entity: 'checkout_payment_preferences', entityId: 'cod' });
    });
    res.json({ enabled });
  });

  router.get('/admin/payment-methods', administrator, (_req, res) => {
    res.json(manualPaymentOptions(db, false));
  });

  router.put('/admin/payment-methods/:provider', administrator, (req, res) => {
    const option = paymentOption.omit({ active: true }).parse({ ...req.body, provider: req.params.provider });
    transaction(db, () => {
      run(db, `INSERT INTO manual_payment_settings (provider, account_type, recipient, instructions, active)
        VALUES (?, ?, ?, ?, 0) ON CONFLICT(provider) DO UPDATE SET account_type = excluded.account_type,
        recipient = excluded.recipient, instructions = excluded.instructions`,
        option.provider, option.accountType, option.recipient, option.instructions);
      audit(db, { actorId: req.user!.id, action: 'update', entity: 'manual_payment_settings', entityId: option.provider, details: { provider: option.provider } });
    });
    res.json(manualPaymentOptions(db, false).find(entry => entry.provider === option.provider));
  });

  router.patch('/admin/payment-methods/:provider', administrator, (req, res) => {
    const provider = manualPaymentProvider.parse(req.params.provider);
    const { active } = z.object({ active: z.boolean() }).parse(req.body);

    const updated = transaction(db, () => {
      const result = run(db, 'UPDATE manual_payment_settings SET active = ? WHERE provider = ?', Number(active), provider);
      if (!result.changes) throw new HttpError(404, 'Save the account details before enabling this payment method.');
      audit(db, { actorId: req.user!.id, action: active ? 'enable' : 'disable', entity: 'manual_payment_settings', entityId: provider });
      return manualPaymentOptions(db, false).find(entry => entry.provider === provider);
    });
    res.json(updated);
  });

  return router;
}
