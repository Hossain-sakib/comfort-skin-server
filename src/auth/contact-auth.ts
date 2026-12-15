import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import type { Request } from 'express';
import { z } from 'zod';
import { startSession } from './auth.ts';
import type { Config } from '../config.ts';
import { contactKind, normalizeContact, readCheckoutProof, writeCheckoutProof } from './contact.ts';
import type { Contact, ContactKind } from './contact.ts';
import { audit, HttpError, one, run, transaction } from '../db.ts';
import type { Mailer } from '../integrations/mailer.ts';
import type { SmsSender } from '../integrations/sms.ts';
import type { User } from '../types.ts';

const minute = 60_000;
const codeLifetime = 10 * minute;
const proofLifetime = 30 * minute;
const contactInput = z.object({ kind: contactKind, contact: z.string().max(254) });
const verificationInput = contactInput.extend({
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the six-digit code.'),
  purpose: z.enum(['checkout', 'account']),
  name: z.string().trim().min(2).max(100).optional(),
});

interface Challenge {
  id: number;
  code_hash: string;
  created_at: number;
  expires_at: number;
  failed_attempts: number;
  delivered: number;
  used_at: number | null;
}

function tokenHash(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

function codeHash(secret: string, identity: Contact, code: string) {
  return createHmac('sha256', secret).update(JSON.stringify([identity.kind, identity.contact, code])).digest('hex');
}

function checkoutProof(db: DatabaseSync, req: Request) {
  const token = readCheckoutProof(req);
  return token ? one<Contact>(db, `SELECT kind, contact FROM checkout_contact_proofs
    WHERE token_hash = ? AND expires_at > ?`, tokenHash(token), Date.now()) : undefined;
}

function verifiedCustomer(db: DatabaseSync, identity: Contact, name?: string): User {
  const field = identity.kind === 'email' ? 'email' : 'phone';
  const existing = one<User & { active: number; contact_verified_at: number | null }>(db,
    `SELECT id, name, email, phone, role, active, contact_verified_at FROM users WHERE ${field} = ?`, identity.contact);
  if (existing) {
    const { active, contact_verified_at, ...user } = existing;
    if (!active || user.role !== 'customer') throw new HttpError(403, 'This contact cannot be used for customer accounts.');
    if (contact_verified_at === null) {
      run(db, 'UPDATE users SET contact_verified_at = ? WHERE id = ?', Date.now(), user.id);
      run(db, 'DELETE FROM sessions WHERE user_id = ?', user.id);
    }
    return { ...user, contactVerified: true };
  }
  if (!name) throw new HttpError(404, 'No account uses this contact. You can create one at checkout.');
  const email = identity.kind === 'email' ? identity.contact : null;
  const phone = identity.kind === 'phone' ? identity.contact : null;
  const result = run(db, `INSERT INTO users (email,phone,name,password_hash,contact_verified_at)
    VALUES (?, ?, ?, '', ?)`, email, phone, name, Date.now());
  const user: User = { id: Number(result.lastInsertRowid), name, email, phone, role: 'customer', contactVerified: true };
  audit(db, { actorId: user.id, action: 'create_account', entity: 'user', entityId: user.id });
  return user;
}

export function createUnverifiedCheckoutCustomer(db: DatabaseSync, details: { name: string; email: string; phone: string }) {
  const email = details.email || null;
  const phone = email ? null : details.phone;
  if (one(db, 'SELECT id FROM users WHERE email = ? OR phone = ?', email, phone)) return null;
  const result = run(db, "INSERT INTO users (email, phone, name, password_hash) VALUES (?, ?, ?, '')", email, phone, details.name);
  const id = Number(result.lastInsertRowid);
  audit(db, { action: 'create_checkout_account', entity: 'user', entityId: id });
  return id;
}

export function customerForCheckout(db: DatabaseSync, req: Request, details: { name: string; email: string; phone: string }): User {
  if (req.user) {
    if (req.user.role !== 'customer') throw new HttpError(403, 'Sign out of the staff account to check out.');
    if (req.user.contactVerified && (req.user.email === details.email || req.user.phone === details.phone)) return req.user;
    throw new HttpError(428, 'Use your verified account email or mobile number at checkout.');
  }

  const identity = checkoutProof(db, req);
  if (!identity || details[identity.kind] !== identity.contact) {
    throw new HttpError(428, 'Verify your email or mobile number before placing the order.');
  }
  return verifiedCustomer(db, identity, details.name);
}

export function createContactAuth(db: DatabaseSync, config: Config, delivery: { mailer?: Mailer; sms?: SmsSender }) {
  const router = Router();
  const secret = config.contactOtpSecret;
  const senders: Partial<Record<ContactKind, (destination: string, text: string) => Promise<void>>> = {};
  const { mailer, sms } = delivery;
  if (mailer) senders.email = (to, text) => mailer.send({ to, subject: 'Your Comfort Skin verification code', text });
  if (sms) senders.phone = (to, text) => sms.send({ to, text });
  const methods = Object.keys(senders) as ContactKind[];
  if (methods.length && !secret) throw new Error('Set CONTACT_OTP_SECRET to enable contact verification.');

  router.get('/auth/contact/status', (req, res) => res.json({ verified: checkoutProof(db, req) ?? null }));

  router.post('/auth/contact/request', async (req, res) => {
    const input = contactInput.parse(req.body);
    const identity = normalizeContact(input.kind, input.contact);
    const send = senders[identity.kind];
    if (!send || !secret) throw new HttpError(503, 'This verification method is currently unavailable.');
    const origin = req.ip ?? 'unknown';
    const code = String(randomInt(1_000_000)).padStart(6, '0');
    const now = Date.now();
    const id = transaction(db, () => {
      run(db, 'DELETE FROM contact_challenges WHERE created_at <= ?', now - 24 * 60 * minute);
      run(db, 'DELETE FROM checkout_contact_proofs WHERE expires_at <= ?', now);
      const recent = one<{ count: number; last: number | null }>(db,
        `SELECT COUNT(*) AS count, MAX(created_at) AS last FROM contact_challenges
         WHERE kind = ? AND contact = ? AND created_at > ?`, identity.kind, identity.contact, now - 60 * minute)!;
      const originCount = one<{ count: number }>(db,
        'SELECT COUNT(*) AS count FROM contact_challenges WHERE origin = ? AND created_at > ?', origin, now - 60 * minute)!;
      if ((recent.last !== null && now - recent.last < minute) || recent.count >= 5 || originCount.count >= 100) {
        throw new HttpError(429, 'Too many code requests. Wait before requesting another code.');
      }
      return Number(run(db, `INSERT INTO contact_challenges (kind,contact,code_hash,origin,created_at,expires_at)
        VALUES (?, ?, ?, ?, ?, ?)`, identity.kind, identity.contact, codeHash(secret, identity, code), origin, now, now + codeLifetime).lastInsertRowid);
    });
    try {
      await send(identity.contact, `Comfort Skin code: ${code}. It expires in 10 minutes. Keep this code private.`);
    } catch {
      throw new HttpError(503, 'The code could not be sent. Please try again shortly.');
    }
    run(db, 'UPDATE contact_challenges SET delivered = 1 WHERE id = ?', id);
    res.status(202).json({ sent: true });
  });

  router.post('/auth/contact/verify', (req, res) => {
    const input = verificationInput.parse(req.body);
    const identity = normalizeContact(input.kind, input.contact);
    if (!secret || !senders[identity.kind]) throw new HttpError(503, 'This verification method is currently unavailable.');
    if (req.user?.role && req.user.role !== 'customer') throw new HttpError(403, 'Sign out of the staff account to continue.');
    const now = Date.now();
    const correct = transaction(db, () => {
      const challenge = one<Challenge>(db, `SELECT id, code_hash, created_at, expires_at, failed_attempts, delivered, used_at
        FROM contact_challenges WHERE kind = ? AND contact = ? AND delivered = 1 ORDER BY id DESC LIMIT 1`, identity.kind, identity.contact);
      if (!challenge || challenge.used_at !== null || challenge.expires_at <= now || challenge.failed_attempts >= 5) return false;
      const expected = Buffer.from(challenge.code_hash, 'hex');
      const actual = Buffer.from(codeHash(secret, identity, input.code), 'hex');
      if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
        run(db, 'UPDATE contact_challenges SET failed_attempts = failed_attempts + 1 WHERE id = ?', challenge.id);
        return false;
      }
      run(db, 'UPDATE contact_challenges SET used_at = ? WHERE id = ?', now, challenge.id);
      return true;
    });
    if (!correct) throw new HttpError(400, 'That code is incorrect or expired. Request a new code if needed.');

    if (input.purpose === 'account') {
      const user = transaction(db, () => verifiedCustomer(db, identity, input.name));
      startSession(db, req, res, config, user.id);
      res.json({ verified: identity, user });
      return;
    }

    const token = randomBytes(32).toString('base64url');
    transaction(db, () => {
      const previous = readCheckoutProof(req);
      if (previous) run(db, 'DELETE FROM checkout_contact_proofs WHERE token_hash = ?', tokenHash(previous));
      run(db, 'INSERT INTO checkout_contact_proofs (token_hash, kind, contact, expires_at) VALUES (?, ?, ?, ?)',
        tokenHash(token), identity.kind, identity.contact, now + proofLifetime);
    });
    writeCheckoutProof(res, config, token, proofLifetime);
    res.json({ verified: identity });
  });
  return { router, methods };
}
