import type { DatabaseSync } from 'node:sqlite';
import { one, run } from '../db.ts';

type Photo = string | {
  src?: string;
  url?: string;
  alt?: string;
  kind?: string;
  color?: string | null;
  brand?: string;
};
type Gallery = { name: string; images: string };

function matchesColour(photo: Photo, color: string) {
  return typeof photo !== 'string' && photo.kind !== 'packaging' && photo.color === color;
}

export function variantPhotos(db: DatabaseSync, productId: number) {
  const product = one<Gallery>(db, 'SELECT images FROM products WHERE id = ?', productId);
  const photos = new Map<string, string>();
  if (!product) return photos;

  for (const entry of JSON.parse(product.images) as Photo[]) {
    if (typeof entry === 'string' || !entry.color || !matchesColour(entry, entry.color)) continue;
    const source = entry.src ?? entry.url;
    if (source && !photos.has(entry.color)) photos.set(entry.color, source);
  }
  return photos;
}

export function saveVariantPhoto(db: DatabaseSync, productId: number, color: string, brand: string, source: string | null) {
  const product = one<Gallery>(db, 'SELECT name, images FROM products WHERE id = ?', productId);
  if (!product) return;
  const images = JSON.parse(product.images) as Photo[];
  const index = images.findIndex(entry => matchesColour(entry, color));
  if (index < 0 && !source) return;
  const current = images[index];
  if (current && typeof current === 'object' && (current.src ?? current.url) === source) return;

  const next = source ? images.filter((_, position) => position !== index)
    : images.filter(entry => !matchesColour(entry, color));
  if (source) next.splice(index < 0 ? next.length : index, 0, {
    src: source, kind: 'product', color, alt: `${product.name} · ${color}`,
    ...(brand && { brand }),
  });
  run(db, 'UPDATE products SET images = ? WHERE id = ?', JSON.stringify(next), productId);
}


export function appendVariantPhotos(db: DatabaseSync, productId: number, color: string, brand: string, sources: string[]) {
  const product = one<Gallery>(db, 'SELECT name, images FROM products WHERE id = ?', productId);
  if (!product) return;
  const images = JSON.parse(product.images) as Photo[];
  const existing = new Set(images.filter(entry => matchesColour(entry, color))
    .map(entry => typeof entry === 'string' ? entry : entry.src ?? entry.url));
  for (const src of new Set(sources)) {
    if (existing.has(src)) continue;
    images.push({ src, kind: 'product', color, alt: `${product.name} · ${color}`, ...(brand && { brand }) });
  }
  run(db, 'UPDATE products SET images = ? WHERE id = ?', JSON.stringify(images), productId);
}
