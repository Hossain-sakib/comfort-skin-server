import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { HttpError } from '../db.ts';

function tokenKey(secret: string) {
  return createHmac('sha256', secret).update('comfort-skin:meta-conversions:v1').digest();
}

export function encryptMetaToken(token: string, secret: string, pixelId: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', tokenKey(secret), iv);
  cipher.setAAD(Buffer.from(pixelId));
  const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
}

export function decryptMetaToken(value: string, secret: string, pixelId: string) {
  try {
    const encrypted = Buffer.from(value, 'base64');
    const cipher = createDecipheriv('aes-256-gcm', tokenKey(secret), encrypted.subarray(0, 12));
    cipher.setAAD(Buffer.from(pixelId));
    cipher.setAuthTag(encrypted.subarray(12, 28));
    return Buffer.concat([cipher.update(encrypted.subarray(28)), cipher.final()]).toString('utf8');
  } catch {
    throw new HttpError(409, 'The saved token cannot be read. Enter a new access token and save.');
  }
}

export async function sendMetaTestEvent(pixelId: string, token: string, code: string) {
  const email = createHash('sha256').update('comfort-skin-test@example.com').digest('hex');
  let response: Response;
  try {
    response = await fetch(`https://graph.facebook.com/v25.0/${pixelId}/events`, {
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        test_event_code: code,
        data: [{
          event_name: 'ComfortSkinConnectionTest',
          event_time: Math.floor(Date.now() / 1000),
          event_id: randomUUID(),
          action_source: 'website',
          event_source_url: 'https://comfortskinbd.com/',
          user_data: { em: [email] },
        }],
      }),
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    throw new HttpError(502, 'Could not reach Meta. Try again in a moment.');
  }
  const result = await response.json().catch(() => null);
  if (!response.ok || typeof result?.events_received !== 'number' || result.events_received < 1) {
    throw new HttpError(502, 'Meta did not accept the test event. Check the dataset ID, token and test event code.');
  }
}
