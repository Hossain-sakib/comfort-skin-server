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

export function variantPhoto(db: DatabaseSync, productId: number, color: string) {
  const product = one<Gallery>(db, 'SELECT images FROM products WHERE id = ?', productId);
  const photo = product && (JSON.parse(product.images) as Photo[]).find(entry => matchesColour(entry, color));
  return typeof photo === 'object' && photo ? photo.src ?? photo.url ?? null : null;
}

export function saveVariantPhoto(db: DatabaseSync, productId: number, color: string, brand: string, source: string | null) {
  const product = one<Gallery>(db, 'SELECT name, images FROM products WHERE id = ?', productId);
  if (!product) return;
  const images = JSON.parse(product.images) as Photo[];
  const index = images.findIndex(entry => matchesColour(entry, color));
  if (index < 0 && !source) return;
  const current = images[index];
  if (current && typeof current === 'object' && (current.src ?? current.url) === source) return;

  const next = images.filter(entry => !matchesColour(entry, color));
  if (source) next.splice(index < 0 ? next.length : index, 0, {
    src: source, kind: 'product', color, alt: `${product.name} · ${color}`,
    ...(brand && { brand }),
  });
  run(db, 'UPDATE products SET images = ? WHERE id = ?', JSON.stringify(next), productId);
}
