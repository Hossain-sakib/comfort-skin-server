import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { changeStock } from '../commerce/stock.ts';
import { audit, HttpError, run, transaction } from '../db.ts';
import { id, money, record, shortText, sku } from './backoffice-utils.ts';

const variantSize = shortText.max(40);

export const generationInput = z.object({
  colours: z.array(shortText).min(1).max(30),
  sizes: z.array(variantSize).min(1).max(12),
  packs: z.array(z.object({ packSize: z.union([z.literal(1), z.literal(3)]), price: money, quantity: z.number().int().min(0).max(10000) })).min(1).max(2),
  openingStock: z.array(z.object({
    colour: shortText,
    size: variantSize,
    quantity: z.number().int().min(0).max(10000),
  })).max(150).optional(),
  locationId: id.optional(),
  skuPrefix: sku.max(60).optional(),
  swatches: z.array(z.object({
    colour: shortText,
    value: z.string().regex(/^#[0-9a-f]{6}$/i).nullish(),
    band: z.string().regex(/^#[0-9a-f]{6}$/i).nullish(),
  })).max(30).optional(),
}).superRefine(({ colours, sizes, packs, locationId, swatches = [], openingStock = [] }, ctx) => {
  if (new Set(sizes.map(size => size.toLowerCase())).size !== sizes.length) ctx.addIssue({ code: 'custom', path: ['sizes'], message: 'Each size must be unique.' });
  if (colours.length * sizes.length * packs.length > 300) ctx.addIssue({ code: 'custom', message: 'Generate up to 300 variants at a time.' });
  if (new Set(packs.map(pack => pack.packSize)).size !== packs.length) ctx.addIssue({ code: 'custom', message: 'Select each pack type once.' });
  const selected = new Set(colours);
  if (swatches.some(({ colour }) => !selected.has(colour)) || new Set(swatches.map(({ colour }) => colour)).size !== swatches.length) {
    ctx.addIssue({ code: 'custom', path: ['swatches'], message: 'Set at most one swatch for each selected colour.' });
  }
  const stockKeys = new Set(openingStock.map(({ colour, size }) => JSON.stringify([colour, size])));
  if (stockKeys.size !== openingStock.length || openingStock.some(entry => !selected.has(entry.colour) || !sizes.includes(entry.size))
      || (openingStock.length > 0 && !packs.some(pack => pack.packSize === 1))) {
    ctx.addIssue({ code: 'custom', path: ['openingStock'], message: 'Enter one stock quantity per selected colour and size.' });
  }
  if ((packs.some(pack => pack.quantity > 0) || openingStock.some(entry => entry.quantity > 0)) && !locationId) ctx.addIssue({ code: 'custom', message: 'Choose a stock location.' });
});

export function fillNamedSwatch(db: DatabaseSync, productId: number, colour: string) {
  run(db, `INSERT INTO product_swatches (product_id, color, swatch_body, swatch_band)
    SELECT ?, ?, body, band FROM catalog_swatch_defaults WHERE colour = ? COLLATE NOCASE
    ON CONFLICT (product_id, color) DO UPDATE SET
      swatch_body = COALESCE(product_swatches.swatch_body, excluded.swatch_body),
      swatch_band = COALESCE(product_swatches.swatch_band, excluded.swatch_band)`, productId, colour, colour);
}

export function generateVariants(db: DatabaseSync, productId: number, actorId: number, input: z.infer<typeof generationInput>) {
  return transaction(db, () => {
    const product = record(db, 'products', productId);
    if (product.slug === 'boxer') throw new HttpError(409, 'Add a brand option from the Boxer product editor.');
    if (db.prepare('SELECT 1 FROM catalog_group_members WHERE source_product_id = ?').get(productId)) {
      throw new HttpError(409, 'Add variants on the grouped product.');
    }
    if (input.locationId && !db.prepare('SELECT 1 FROM locations WHERE id = ? AND active = 1').get(input.locationId)) {
      throw new HttpError(409, 'Choose an active stock location.');
    }

    const existing = db.prepare('SELECT 1 FROM variants WHERE product_id = ? AND color = ? COLLATE NOCASE AND size = ? COLLATE NOCASE AND pack_size = ?');
    const skuTaken = db.prepare('SELECT 1 FROM variants WHERE sku = ?');
    const prefix = input.skuPrefix ?? `CS-P${productId}`;
    let serial = 1;
    const openingStock = new Map(input.openingStock?.map(({ colour, size, quantity }) => [JSON.stringify([colour, size]), quantity] as const));
    let created = 0;
    let skipped = 0;
    for (const colour of input.colours) for (const size of input.sizes) for (const pack of input.packs) {
      if (existing.get(productId, colour, size, pack.packSize)) { skipped++; continue; }
      let sku = `${prefix}-V${serial++}`;
      while (skuTaken.get(sku)) sku = `${prefix}-V${serial++}`;
      const variantId = Number(run(db, 'INSERT INTO variants (product_id, sku, color, size, pack_size, price, active) VALUES (?, ?, ?, ?, ?, ?, 1)',
        productId, sku, colour, size, pack.packSize, pack.price).lastInsertRowid);
      const quantity = (pack.packSize === 1 ? openingStock.get(JSON.stringify([colour, size])) : undefined) ?? pack.quantity;
      if (quantity && input.locationId) changeStock(db, { variantId, locationId: input.locationId, onHandDelta: quantity, reservedDelta: 0, reason: 'opening_stock', actorId });
      created++;
    }
    const swatches = input.swatches ?? [];
    for (const { colour, value, band } of swatches) {
      run(db, `INSERT INTO product_swatches (product_id, color, swatch_body, swatch_band)
        SELECT DISTINCT product_id, color, ?, ? FROM variants WHERE product_id = ? AND color = ? COLLATE NOCASE
        ON CONFLICT (product_id, color) DO UPDATE SET
          swatch_body = CASE WHEN ? THEN excluded.swatch_body ELSE product_swatches.swatch_body END,
          swatch_band = CASE WHEN ? THEN excluded.swatch_band ELSE product_swatches.swatch_band END`,
      value ?? null, band ?? null, productId, colour, Number(value !== undefined), Number(band !== undefined));
    }
    for (const colour of input.colours) {
      const names = db.prepare('SELECT DISTINCT color FROM variants WHERE product_id = ? AND color = ? COLLATE NOCASE').all(productId, colour);
      for (const name of names) fillNamedSwatch(db, productId, String(name.color));
    }
    if (created || swatches.length) audit(db, {
      actorId, action: 'generate_variants', entity: 'product', entityId: productId, details: { created, skipped, swatches },
    });
    return { created, skipped };
  });
}
