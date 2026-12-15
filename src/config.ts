import { dirname, isAbsolute, resolve } from 'node:path';
import { z } from 'zod';

const listenTarget = z.preprocess((value) => {
  if (typeof value !== 'string') return value;
  if (/^\d+$/.test(value.trim())) return Number(value);
  return value.startsWith('unix:') ? value.slice(5) : value;
}, z.union([z.number(), z.string()]).refine((value) => typeof value === 'number'
  ? Number.isInteger(value) && value >= 0 && value <= 65535
  : isAbsolute(value) && !value.includes('\0'), 'PORT must be a TCP port or an absolute Unix socket path.'));

const environment = z.object({
  HOST: z.string().default('127.0.0.1'),
  PORT: listenTarget.default(4000),
  DATABASE_PATH: z.string().default('./data/comfort-skin.sqlite'),
  UPLOAD_DIR: z.string().min(1).optional(),
  STOREFRONT_DIR: z.string().min(1).optional(),
  ALLOWED_ORIGINS: z.string().default('http://localhost:5173,http://127.0.0.1:5173'),
  COOKIE_SECURE: z.enum(['true', 'false']).optional(),
  RESERVATION_MINUTES: z.coerce.number().int().min(1).max(1440).default(120),
  SHIPPING_FEE_MINOR: z.coerce.number().int().min(0).max(1_000_000).default(8000),
  CHECKOUT_CONTACT_VERIFICATION_REQUIRED: z.enum(['true', 'false']).optional(),
  CONTACT_VERIFICATION_REQUIRED: z.enum(['true', 'false']).optional(),
  PROVIDER_CREDENTIALS_SECRET: z.string().min(32).optional(),
  META_CREDENTIALS_SECRET: z.string().min(32).optional(),
  CONTACT_OTP_SECRET: z.string().min(32).optional(),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
});

export function getConfig(env = process.env) {
  const parsed = environment.parse(env);
  const databasePath = parsed.DATABASE_PATH === ':memory:' ? ':memory:' : resolve(parsed.DATABASE_PATH);
  return {
    host: parsed.HOST,
    port: parsed.PORT,
    databasePath,
    uploadDir: resolve(parsed.UPLOAD_DIR ?? resolve(databasePath === ':memory:' ? 'data' : dirname(databasePath), 'uploads')),
    storefrontDir: parsed.STOREFRONT_DIR ? resolve(parsed.STOREFRONT_DIR) : undefined,
    allowedOrigins: new Set(parsed.ALLOWED_ORIGINS.split(',').map((origin) => origin.trim()).filter(Boolean)),
    cookieSecure: parsed.COOKIE_SECURE === undefined ? parsed.NODE_ENV === 'production' : parsed.COOKIE_SECURE === 'true',
    reservationMinutes: parsed.RESERVATION_MINUTES,
    shippingFee: parsed.SHIPPING_FEE_MINOR,
    checkoutContactVerificationRequired: parsed.CHECKOUT_CONTACT_VERIFICATION_REQUIRED === 'true',
    contactVerificationRequired: parsed.NODE_ENV === 'production' || parsed.CONTACT_VERIFICATION_REQUIRED === 'true',
    providerCredentialsSecret: parsed.PROVIDER_CREDENTIALS_SECRET,
    metaCredentialsSecret: parsed.META_CREDENTIALS_SECRET,
    contactOtpSecret: parsed.CONTACT_OTP_SECRET,
    environment: parsed.NODE_ENV,
  };
}

export type Config = ReturnType<typeof getConfig>;
