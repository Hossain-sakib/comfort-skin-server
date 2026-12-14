import { createHash, randomBytes, randomUUID, scrypt, scryptSync, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { raw, Router } from 'express';
import { z } from 'zod';
import { clearCheckoutProof, readCheckoutProof } from "./contact.js";
import { audit, HttpError, one, run, transaction } from "../db.js";
const scryptAsync = promisify(scrypt);
const cookieName = 'comfort_skin_session';
const sessionTime = 7 * 24 * 60 * 60 * 1000;
const passwordLength = 64;
const fallbackSalt = Buffer.from('comfort-skin-sign-in-salt', 'utf8');
const credentials = z.object({ email: z.email().max(254).trim().toLowerCase(), password: z.string().min(1).max(128) });
const registration = credentials.extend({ name: z.string().trim().min(2).max(100), password: z.string().min(12).max(128) });
function encodePassword(salt, key) {
    return `scrypt:${salt.toString('hex')}:${key.toString('hex')}`;
}
export function hashPassword(password) {
    const salt = randomBytes(16);
    return encodePassword(salt, scryptSync(password, salt, passwordLength));
}
async function createPasswordHash(password) {
    const salt = randomBytes(16);
    return encodePassword(salt, await scryptAsync(password, salt, passwordLength));
}
async function verifyPassword(password, encoded) {
    const [algorithm, salt, expected] = encoded?.split(':') ?? [];
    const valid = algorithm === 'scrypt' && salt !== undefined && /^[0-9a-f]{32}$/.test(salt)
        && expected !== undefined && /^[0-9a-f]{128}$/.test(expected);
    const key = await scryptAsync(password, valid ? Buffer.from(salt, 'hex') : fallbackSalt, passwordLength);
    return valid && timingSafeEqual(key, Buffer.from(expected, 'hex'));
}
function digest(token) {
    return createHash('sha256').update(token).digest('hex');
}
function getToken(req) {
    const found = req.headers.cookie?.split(';').map((cookie) => cookie.trim()).find((cookie) => cookie.startsWith(cookieName + '='));
    const token = found?.slice(cookieName.length + 1);
    return token && /^[\w-]{43}$/.test(token) ? token : undefined;
}
function cookieOptions(config) {
    return { httpOnly: true, sameSite: 'lax', secure: config.cookieSecure, path: '/api' };
}
export function startSession(db, req, res, config, userId) {
    const token = randomBytes(32).toString('base64url');
    transaction(db, () => {
        const previous = getToken(req);
        if (previous)
            run(db, 'DELETE FROM sessions WHERE token_hash = ?', digest(previous));
        run(db, 'DELETE FROM sessions WHERE expires_at <= ?', Date.now());
        run(db, 'INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)', digest(token), userId, Date.now() + sessionTime);
    });
    res.cookie(cookieName, token, { ...cookieOptions(config), maxAge: sessionTime });
}
export function sessionMiddleware(db, config) {
    return (req, _res, next) => {
        const token = getToken(req);
        if (token) {
            const record = one(db, `SELECT u.id, u.name, u.email, u.phone, u.role, u.contact_verified_at,
        (SELECT version FROM user_profile_photos WHERE user_id = u.id) AS photoVersion FROM users u
        JOIN sessions s ON s.user_id = u.id WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1
        AND (? = 0 OR u.role <> 'customer' OR u.contact_verified_at IS NOT NULL)`, digest(token), Date.now(), Number(config.contactVerificationRequired));
            if (record) {
                const { contact_verified_at, photoVersion, ...user } = record;
                req.user = { ...user, ...(photoVersion ? { photoVersion } : {}), contactVerified: contact_verified_at !== null };
            }
        }
        next();
    };
}
export function requireRoles(...allowed) {
    return (req, _res, next) => {
        if (!req.user)
            return next(new HttpError(401, 'Sign in to continue.'));
        if (allowed.length && !allowed.includes(req.user.role))
            return next(new HttpError(403, 'You do not have access to this action.'));
        next();
    };
}
export function createAuthRouter(db, config) {
    const router = Router();
    const attempts = new Map();
    const windowMs = 15 * 60 * 1000;
    function throttle(req, email) {
        const now = Date.now();
        if (attempts.size >= 5_000) {
            for (const [address, attempt] of attempts)
                if (attempt.until <= now)
                    attempts.delete(address);
        }
        const ip = req.ip ?? 'unknown';
        for (const [key, max] of [[ip, 60], [`${ip}/${email}`, 12]]) {
            const entry = attempts.get(key);
            if (entry && entry.until > now) {
                if (entry.count >= max)
                    throw new HttpError(429, 'Too many attempts. Try again in a few minutes.');
                entry.count++;
            }
            else {
                if (attempts.size >= 10_000)
                    throw new HttpError(429, 'Sign-in is busy. Try again in a few minutes.');
                attempts.set(key, { count: 1, until: now + windowMs });
            }
        }
        return `${ip}/${email}`;
    }
    router.get('/auth/me', (req, res) => res.json({ user: req.user ?? null }));
    const photoPath = '/auth/me/photo';
    router.get(photoPath, requireRoles(), (req, res) => {
        const photo = one(db, 'SELECT image FROM user_profile_photos WHERE user_id = ?', req.user.id);
        if (!photo)
            throw new HttpError(404, 'No profile photo has been uploaded.');
        res.set('Cache-Control', 'private, no-store').set('X-Content-Type-Options', 'nosniff')
            .type('image/jpeg').send(Buffer.from(photo.image));
    });
    router.put(photoPath, requireRoles(), raw({ type: 'image/jpeg', limit: '256kb' }), (req, res) => {
        const image = req.body;
        if (!req.is('image/jpeg') || !Buffer.isBuffer(image) || image.length < 5 ||
            !image.subarray(0, 3).equals(Buffer.from([255, 216, 255])) || image.readUInt16BE(image.length - 2) !== 0xffd9) {
            throw new HttpError(415, 'Upload a valid JPEG profile photo.');
        }
        const user = req.user;
        const photoVersion = randomUUID();
        run(db, `INSERT INTO user_profile_photos (user_id, version, image) VALUES (?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET version = excluded.version, image = excluded.image`, user.id, photoVersion, image);
        res.json({ user: { ...user, photoVersion } });
    });
    router.delete(photoPath, requireRoles(), (req, res) => {
        const user = req.user;
        run(db, 'DELETE FROM user_profile_photos WHERE user_id = ?', user.id);
        res.json({ user: { ...user, photoVersion: null } });
    });
    router.patch('/auth/me', requireRoles(), (req, res) => {
        const { name } = z.object({ name: z.string().trim().min(2).max(100).refine(value => !/\p{Cc}/u.test(value), 'Use a single line for your name.') }).parse(req.body);
        const user = req.user;
        if (name !== user.name) {
            transaction(db, () => {
                run(db, 'UPDATE users SET name = ? WHERE id = ?', name, user.id);
                audit(db, { actorId: user.id, action: 'update_profile', entity: 'user', entityId: user.id });
            });
        }
        res.json({ user: { ...user, name } });
    });
    router.post('/auth/register', async (req, res) => {
        if (config.contactVerificationRequired)
            throw new HttpError(403, 'Verify your email or mobile number to create an account.');
        const { name, email, password } = registration.parse(req.body);
        const key = throttle(req, email);
        const hash = await createPasswordHash(password);
        const user = transaction(db, () => {
            if (one(db, 'SELECT 1 FROM users WHERE email = ?', email))
                throw new HttpError(409, 'This email already has an account.');
            const insert = run(db, 'INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)', name, email, hash);
            const user = { id: Number(insert.lastInsertRowid), name, email, role: 'customer' };
            audit(db, { actorId: user.id, action: 'create_account', entity: 'user', entityId: user.id });
            return user;
        });
        attempts.delete(key);
        startSession(db, req, res, config, user.id);
        res.status(201).json({ user });
    });
    router.post('/auth/login', async (req, res) => {
        const { email, password } = credentials.parse(req.body);
        const key = throttle(req, email);
        const record = one(db, 'SELECT id, name, email, role, password_hash FROM users WHERE email = ? AND active = 1', email);
        if (!(await verifyPassword(password, record?.password_hash)) || !record ||
            (config.contactVerificationRequired && record.role === 'customer') ||
            !one(db, 'SELECT 1 FROM users WHERE id = ? AND password_hash = ? AND role = ? AND active = 1', record.id, record.password_hash, record.role)) {
            throw new HttpError(401, 'Email or password is incorrect.');
        }
        attempts.delete(key);
        const { id, name, role } = record;
        startSession(db, req, res, config, id);
        res.json({ user: { id, name, email: record.email, role } });
    });
    router.get('/auth/password', requireRoles(), (req, res) => {
        res.json({ available: req.user.role !== 'customer' || !config.contactVerificationRequired });
    });
    router.put('/auth/password', requireRoles(), async (req, res) => {
        const user = req.user;
        if (user.role === 'customer' && config.contactVerificationRequired) {
            throw new HttpError(403, 'This account signs in with a verification code.');
        }
        const data = z.object({ currentPassword: z.string().min(1).max(128), newPassword: z.string().min(12).max(128) }).parse(req.body);
        if (data.currentPassword === data.newPassword)
            throw new HttpError(400, 'Choose a different new password.');
        const key = throttle(req, user.email ?? String(user.id));
        const saved = one(db, 'SELECT password_hash FROM users WHERE id = ? AND active = 1', user.id);
        if (!saved || !(await verifyPassword(data.currentPassword, saved.password_hash))) {
            throw new HttpError(403, 'Current password is incorrect.');
        }
        const hash = await createPasswordHash(data.newPassword);
        const sessionHash = digest(getToken(req));
        transaction(db, () => {
            const currentSession = one(db, 'SELECT 1 FROM sessions WHERE token_hash = ? AND user_id = ? AND expires_at > ?', sessionHash, user.id, Date.now());
            if (!currentSession)
                throw new HttpError(401, 'Sign in again and retry.');
            const updated = run(db, 'UPDATE users SET password_hash = ? WHERE id = ? AND password_hash = ? AND active = 1', hash, user.id, saved.password_hash);
            if (!updated.changes)
                throw new HttpError(409, 'Your account changed. Sign in again and retry.');
            run(db, 'DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?', user.id, sessionHash);
            audit(db, { actorId: user.id, action: 'change_password', entity: 'user', entityId: user.id });
        });
        attempts.delete(key);
        res.status(204).end();
    });
    router.post('/auth/logout', (req, res) => {
        const token = getToken(req);
        if (token)
            run(db, 'DELETE FROM sessions WHERE token_hash = ?', digest(token));
        const proof = readCheckoutProof(req);
        if (proof)
            run(db, 'DELETE FROM checkout_contact_proofs WHERE token_hash = ?', digest(proof));
        clearCheckoutProof(res, config);
        res.clearCookie(cookieName, cookieOptions(config)).status(204).end();
    });
    return router;
}
