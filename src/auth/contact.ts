import type { Request, Response } from 'express';
import { z } from 'zod';
import type { Config } from '../config.ts';

export const contactKind = z.enum(['email', 'phone']);
export type ContactKind = z.infer<typeof contactKind>;
export type Contact = { kind: ContactKind; contact: string };

export const emailContact = z.string().trim().toLowerCase().pipe(z.email().max(254));
export const phoneContact = z.string().trim().max(30).transform((raw) => {
  const number = raw.replace(/[ .()-]/g, '');
  if (number.startsWith('0')) return '+88' + number;
  return number.startsWith('+') ? number : '+' + number;
}).pipe(z.string().regex(/^\+8801[3-9]\d{8}$/, 'Enter a valid Bangladesh mobile number.'));

export function normalizeContact(kind: ContactKind, value: string): Contact {
  return { kind, contact: (kind === 'email' ? emailContact : phoneContact).parse(value) };
}

const proofCookie = 'comfort_skin_checkout';

function proofCookieOptions(config: Config) {
  return { httpOnly: true, sameSite: 'lax' as const, secure: config.cookieSecure, path: '/api' };
}

export function writeCheckoutProof(res: Response, config: Config, token: string, maxAge: number) {
  res.cookie(proofCookie, token, { ...proofCookieOptions(config), maxAge });
}

export function readCheckoutProof(req: Request) {
  const cookie = req.headers.cookie?.split(';').map((part) => part.trim()).find((part) => part.startsWith(proofCookie + '='));
  const token = cookie?.slice(proofCookie.length + 1);
  return token && /^[\w-]{43}$/.test(token) ? token : undefined;
}

export function clearCheckoutProof(res: Response, config: Config) {
  res.clearCookie(proofCookie, proofCookieOptions(config));
}
