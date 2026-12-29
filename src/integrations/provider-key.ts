import { randomBytes } from 'node:crypto';
import { linkSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';

export function providerKeyFile(databasePath?: string) {
  return databasePath && databasePath !== ':memory:' ? `${databasePath}.provider-key` : undefined;
}

export function readProviderKey(file: string) {
  try {
    const value = readFileSync(file, 'utf8').trim();
    if (!/^[A-Za-z0-9_-]{43}$/.test(value)) throw new Error('Invalid provider key file.');
    return value;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

export function createProviderKey(file: string) {
  const value = randomBytes(32).toString('base64url');
  const temporary = `${file}.${randomBytes(12).toString('hex')}.tmp`;
  writeFileSync(temporary, value, { flag: 'wx', mode: 0o600, flush: true });
  try {
    // Publish the complete key without overwriting one created by another worker.
    linkSync(temporary, file);
    return value;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const existing = readProviderKey(file);
    if (!existing) throw error;
    return existing;
  } finally {
    unlinkSync(temporary);
  }
}
