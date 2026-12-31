import { resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import express from 'express';
import type { ErrorRequestHandler, RequestHandler, Router } from 'express';
import { ZodError } from 'zod';
import { securityHeaders } from './http/security.ts';
import { createMetaRouter } from './marketing/meta.ts';
import { createAuthRouter, sessionMiddleware } from './auth/auth.ts';
import { createCatalogRouter } from './catalog/catalog.ts';
import { createStorefrontRouter } from './catalog/storefront.ts';
import { createProviderSettingsRouter } from './integrations/provider-settings.ts';
import { createShippingSettingsRouter } from './commerce/shipping-settings.ts';
import { createPaymentSettingsRouter } from './commerce/payment-settings.ts';
import { createCommerceRouter } from './commerce/orders.ts';
import type { Config } from './config.ts';
import { createContactAuth } from './auth/contact-auth.ts';
import { HttpError } from './db.ts';
import { createMailer } from './integrations/mailer.ts';
import type { Mailer } from './integrations/mailer.ts';
import { createSmsSender } from './integrations/sms.ts';
import type { SmsSender } from './integrations/sms.ts';

const handleError: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) { next(error); return; }
  if (error instanceof ZodError) {
    const first = error.issues[0];
    const field = first?.path.join('.');
    res.status(400).json({ error: first && field ? `${field}: ${first.message}` : first?.message ?? 'Enter valid request details.' });
    return;
  }
  if (error instanceof URIError) { res.status(400).json({ error: 'This URL contains invalid encoding.' }); return; }
  if (error instanceof HttpError) { res.status(error.status).json({ error: error.message }); return; }
  if (error instanceof SyntaxError && 'status' in error && error.status === 400) {
    res.status(400).json({ error: 'Send a valid JSON request.' });
    return;
  }
  if (error && typeof error === 'object' && 'status' in error && error.status === 413) {
    res.status(413).json({ error: 'This request exceeds the allowed size.' });
    return;
  }
  console.error('Unexpected API error', { method: _req.method });
  res.status(500).json({ error: 'An unexpected error occurred.' });
};

const notFound: RequestHandler = (_req, res) => {
  res.status(404).json({ error: 'This route was not found.' });
};

export function createApp(db: DatabaseSync, config: Config, extensions: Router[] = [],
    delivery: { mailer?: Mailer; sms?: SmsSender } = { mailer: createMailer(), sms: createSmsSender() }) {
  const app = express();
  const contact = createContactAuth(db, config, delivery);
  app.disable('x-powered-by');
  app.use(securityHeaders(config));

  app.use('/api', (req, res, next) => {
    const origin = req.get('Origin');
    if (!origin && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('Sec-Fetch-Site') === 'cross-site') {
      return next(new HttpError(403, 'This origin is not allowed.'));
    }
    if (origin) {
      const localOrigins = [`https://${req.get('Host')}`, `http://${req.get('Host')}`];
      if (!config.allowedOrigins.has(origin) && !localOrigins.includes(origin)) {
        return next(new HttpError(403, 'This origin is not allowed.'));
      }
      res.vary('Origin');
      res.set('Access-Control-Allow-Origin', origin);
      res.set('Access-Control-Allow-Credentials', 'true');
      if (req.method === 'OPTIONS') {
        res.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
        res.set('Access-Control-Allow-Headers', 'Content-Type, Idempotency-Key, X-Filename');
        res.status(204).end();
        return;
      }
    }
    if (req.method !== 'GET' || req.path.startsWith('/auth') || req.path.startsWith('/orders') || req.path.startsWith('/wholesale') || req.path.startsWith('/admin')) {
      res.set('Cache-Control', 'no-store');
    }
    next();
  });
  app.use('/api', express.json({ limit: '128kb' }), sessionMiddleware(db, config));
  app.get('/api/health', (_req, res) => {
    db.prepare('SELECT 1').get();
    res.json({ status: 'ok', currency: 'BDT' });
  });
  app.use('/api', createAuthRouter(db, config), createMetaRouter(db, config.metaCredentialsSecret ?? config.contactOtpSecret), contact.router, createCatalogRouter(db, config.environment !== 'production'), createCommerceRouter(db, config, contact.methods), createPaymentSettingsRouter(db), createShippingSettingsRouter(db, config.shippingFee), createProviderSettingsRouter(db, config.providerCredentialsSecret, config.databasePath), ...extensions);
  app.use('/api', notFound);

  const storefrontDir = config.storefrontDir;
  if (storefrontDir) {
    app.use('/catalog', express.static(resolve(config.uploadDir, 'catalog'), { index: false, redirect: false, maxAge: '1d' }));
    app.use(createStorefrontRouter(db, storefrontDir, config.environment === 'production'));
  }

  app.use(notFound);
  app.use(handleError);
  return app;
}
