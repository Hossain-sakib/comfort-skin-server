import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { z } from 'zod';
import { requireRoles } from '../auth/auth.ts';
import { all, audit, HttpError, one, run, transaction } from '../db.ts';
import { createProviderKey, providerKeyFile, readProviderKey } from './provider-key.ts';

const providers = [
  { id: 'sslcommerz', name: 'SSLCOMMERZ', category: 'payment' },
  { id: 'aamarpay', name: 'aamarPay', category: 'payment' },
  { id: 'shurjopay', name: 'shurjoPay', category: 'payment' },
  { id: 'portwallet', name: 'PortWallet', category: 'payment' },
  { id: 'eps', name: 'EPS', category: 'payment' },
  { id: 'pathao', name: 'Pathao Courier', category: 'shipping' },
  { id: 'steadfast', name: 'Steadfast Courier', category: 'shipping' },
  { id: 'redx', name: 'REDX', category: 'shipping' },
  { id: 'ecourier', name: 'eCourier', category: 'shipping' },
  { id: 'paperfly', name: 'Paperfly', category: 'shipping' },
] as const;

const credentialsInput = z.object({
  mode: z.enum(['sandbox', 'production']),
  credentials: z.array(z.object({
    name: z.string().trim().regex(/^[A-Za-z][A-Za-z0-9_. -]{0,59}$/),
    value: z.string().min(1).max(4096).refine(value => value.trim().length > 0, 'Enter the credential value.'),
  })).min(1).max(12).refine(entries => new Set(entries.map(entry => entry.name.toLowerCase())).size === entries.length, 'Credential names must be unique.'),
});

type Mode = z.infer<typeof credentialsInput>['mode'];

function providerId(value: unknown) {
  const match = providers.find(provider => provider.id === value);
  if (!match) throw new HttpError(404, 'Provider not found.');
  return match.id;
}

function sealCredentials(secret: string, provider: string, mode: Mode, credentials: unknown) {
  const key = createHash('sha256').update('comfort-skin-provider-credentials:v1:').update(secret).digest();
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.from(`${provider}:${mode}`));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(credentials), 'utf8'), cipher.final()]);
  return ['v1', nonce.toString('base64url'), cipher.getAuthTag().toString('base64url'), ciphertext.toString('base64url')].join('.');
}

export function createProviderSettingsRouter(db: DatabaseSync, configuredSecret?: string, databasePath?: string) {
  const router = Router();
  const administrator = requireRoles('admin');
  const path = '/admin/provider-connections';
  const keyFile = providerKeyFile(databasePath);

  function storageKey() {
    return (keyFile ? readProviderKey(keyFile) : undefined) ?? configuredSecret;
  }

  function isStorageReady(hasSavedCredentials: boolean) {
    try {
      return Boolean(storageKey() || (keyFile && !hasSavedCredentials));
    } catch {
      return false;
    }
  }

  function keyForSave() {
    try {
      const existing = storageKey();
      if (existing) return existing;
      if (keyFile && !one(db, 'SELECT 1 FROM provider_connections LIMIT 1')) return createProviderKey(keyFile);
    } catch {
      throw new HttpError(503, 'Secure credential storage could not be opened. Contact the site administrator.');
    }
    throw new HttpError(409, 'The credential encryption key is unavailable. Restore the server key before saving credentials.');
  }

  router.get(path, administrator, (_req, res) => {
    res.set('Cache-Control', 'no-store');
    const saved = new Map(all<{ provider: string; mode: Mode }>(db,
      'SELECT provider, mode FROM provider_connections').map(row => [row.provider, row.mode]));
    res.json({
      storageReady: isStorageReady(saved.size > 0),
      providers: providers.map(provider => ({
        ...provider,
        mode: saved.get(provider.id) ?? null,
        status: saved.has(provider.id) ? 'credentials_saved' : 'not_configured',
      })),
    });
  });

  router.put(path + '/:provider', administrator, (req, res) => {
    const provider = providerId(req.params.provider);
    const { mode, credentials } = credentialsInput.parse(req.body);
    transaction(db, () => {
      const secret = keyForSave();
      run(db, `INSERT INTO provider_connections (provider, mode, encrypted_credentials) VALUES (?, ?, ?)
        ON CONFLICT(provider) DO UPDATE SET mode = excluded.mode, encrypted_credentials = excluded.encrypted_credentials`,
        provider, mode, sealCredentials(secret, provider, mode, credentials));
      audit(db, { actorId: req.user!.id, action: 'save_credentials', entity: 'provider_connection', entityId: provider, details: { mode } });
    });
    res.set('Cache-Control', 'no-store').json({ status: 'credentials_saved', mode });
  });

  router.delete(path + '/:provider', administrator, (req, res) => {
    const provider = providerId(req.params.provider);
    transaction(db, () => {
      if (run(db, 'DELETE FROM provider_connections WHERE provider = ?', provider).changes) {
        audit(db, { actorId: req.user!.id, action: 'remove_credentials', entity: 'provider_connection', entityId: provider });
      }
    });
    res.status(204).end();
  });

  return router;
}
