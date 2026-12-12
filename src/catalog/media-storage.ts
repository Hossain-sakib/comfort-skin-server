import { constants, copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { all, run, transaction } from '../db.ts';

const photoName = /^[\w-]+\.(?:webp|png|jpe?g)$/i;
const uploadName = /^[a-f0-9-]{36}\.(?:webp|png|jpg)$/;

function copyOnce(source: string, destination: string) {
  try {
    copyFileSync(source, destination, constants.COPYFILE_EXCL);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
}

export function storeCatalogMedia(db: DatabaseSync, uploadDir: string, storefrontDir?: string, legacyDir = resolve('data/uploads')) {
  const existing = all<{ filename: string }>(db, 'SELECT filename FROM campaign_media');
  if (legacyDir !== uploadDir) {
    for (const { filename } of existing) {
      if (!uploadName.test(filename)) continue;
      const source = resolve(legacyDir, filename);
      if (!existsSync(source)) continue;
      mkdirSync(uploadDir, { recursive: true });
      copyOnce(source, resolve(uploadDir, filename));
    }
  }
  if (!storefrontDir) return;

  const catalog = resolve(uploadDir, 'catalog');
  const names = new Set<string>();
  for (const { images } of all<{ images: string }>(db, 'SELECT images FROM products')) {
    const entries: (string | { src?: string; url?: string } | null)[] = JSON.parse(images);
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      const source = typeof entry === 'string' ? entry : entry?.src ?? entry?.url;
      if (!source?.startsWith('/catalog/')) continue;
      const name = source.slice('/catalog/'.length);
      if (photoName.test(name)) names.add(name);
    }
  }

  const imported = new Set(existing.map(({ filename }) => filename));
  transaction(db, () => {
    for (const name of names) {
      const target = resolve(catalog, name);
      if (!existsSync(target)) {
        const source = resolve(storefrontDir, 'catalog', name);
        if (!existsSync(source)) continue;
        mkdirSync(catalog, { recursive: true });
        copyOnce(source, target);
      }
      if (imported.has('catalog/' + name)) continue;
      const ext = name.split('.').at(-1)!.toLowerCase();
      const mime = ext === 'webp' ? 'image/webp' : ext === 'png' ? 'image/png' : 'image/jpeg';
      const bytes = statSync(target).size;
      if (bytes > 0) run(db, 'INSERT OR IGNORE INTO campaign_media (filename, original_name, mime_type, bytes) VALUES (?, ?, ?, ?)', 'catalog/' + name, name, mime, bytes);
    }
  });
}
