import { productInformation } from './product-information.ts';
import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { createContactSettingsRouter, wholesaleContactMessage } from './contact-settings.ts';
import { all, HttpError, one } from '../db.ts';
import { catalogPreviewAction } from '../seed-catalog-drafts.ts';

type Group = { id: number; slug: string; name: string; description: string };
type ProductRow = {
  id: number; slug: string; name: string; description: string;
  category_id: number; category_name: string; category_slug: string;
  box_sizes: string; product_type: string; fabric: string; care: string; size_guide: string;
  information: string | null; highlights: string; fit_notes: string; images: string; featured: number; demo: number; preview: number;
};
type VariantRow = {
  id: number; sku: string; brand: string; color: string; size: string;
  pack_size: number; price: number; availability: number; swatch_body: string | null; swatch_band: string | null;
};

function productView(db: DatabaseSync, product: ProductRow, summary = false) {
  const information = productInformation(product);
  const textBlocks = information.filter(block => block.type === 'text');
  const description = product.information === null ? product.description
    : textBlocks.find(block => !block.title)?.text ?? '';
  const sizeGuide = textBlocks.find(block => block.title.toLowerCase() === 'size guide')?.text ?? '';
  const variants = all<VariantRow>(db, `SELECT v.id, v.sku, v.brand, v.color, v.size, v.pack_size, v.price, ps.swatch_body, ps.swatch_band,
      COALESCE(SUM(CASE WHEN l.active = 1 THEN s.on_hand - s.reserved ELSE 0 END), 0) AS availability
    FROM variants v LEFT JOIN product_swatches ps ON ps.product_id = v.product_id AND ps.color = v.color LEFT JOIN stock s ON s.variant_id = v.id LEFT JOIN locations l ON l.id = s.location_id
    WHERE v.product_id = ? AND v.active = 1 GROUP BY v.id ORDER BY v.id`, product.id);
  const collections = all<Group>(db, `SELECT c.id, c.slug, c.name, c.description FROM collections c
      JOIN product_collections pc ON pc.collection_id = c.id WHERE c.active = 1 AND pc.product_id = ? ORDER BY c.name`, product.id);
  const images = (JSON.parse(product.images) as (string | { src?: string; url?: string; alt?: string; kind?: 'product' | 'packaging'; color?: string; colors?: string[]; brand?: string })[]).map((entry) => {
    const src = typeof entry === 'string' ? entry : entry.src ?? entry.url ?? '';
    return { src, url: src, alt: typeof entry === 'string' ? product.name : entry.alt || product.name,
      ...(typeof entry === 'string' ? {} : { kind: entry.kind, color: entry.color, colors: entry.colors, brand: entry.brand }) };
  }).filter((entry) => entry.src);
  const preview = Boolean(product.preview && variants.length === 0);
  const packOptions = preview ? all<{ pack: number; price: number }>(db, `SELECT pack_size AS pack, MIN(price) AS price FROM variants
    WHERE product_id = ? GROUP BY pack_size ORDER BY pack_size`, product.id) : [];
  return {
    id: product.id, slug: product.slug, name: product.name, description, ...(!summary && { information }),
    category: { id: product.category_id, name: product.category_name, slug: product.category_slug },
    boxSizes: product.box_sizes.split(',').filter(Boolean).map(Number),
    type: product.product_type, productType: product.product_type, collections, images,
    highlights: product.highlights, fitNotes: product.fit_notes,
    material: product.fabric, fabric: product.fabric, care: product.care, sizeGuide,
    featured: Boolean(product.featured), demo: Boolean(product.demo), preview, packOptions,
    variants: variants.map((variant) => ({
      id: variant.id, sku: variant.sku, brand: variant.brand, color: variant.color, size: variant.size,
      pack: variant.pack_size, packSize: variant.pack_size, price: variant.price, availability: variant.availability, swatchBody: variant.swatch_body, swatchBand: variant.swatch_band,
    })),
  };
}

export function publicProductQuery(includeDemoProducts: boolean) {
  return `SELECT p.*, c.name AS category_name, c.slug AS category_slug,
      EXISTS (SELECT 1 FROM audit_log a WHERE a.entity = 'product' AND a.entity_id = CAST(p.id AS TEXT)
        AND a.action = '${catalogPreviewAction}') AS preview
    FROM products p JOIN categories c ON c.id = p.category_id WHERE p.active = 1 AND c.active = 1` +
    (includeDemoProducts ? '' : ' AND p.demo = 0 AND (preview = 1 OR EXISTS (SELECT 1 FROM variants v WHERE v.product_id = p.id AND v.active = 1))');
}

export function findPublicProduct(db: DatabaseSync, slug: string, includeDemoProducts: boolean) {
  const row = one<ProductRow>(db, publicProductQuery(includeDemoProducts) + ' AND p.slug = ?', slug);
  return row ? productView(db, row) : undefined;
}

export function findGroupedSlug(db: DatabaseSync, slug: string) {
  return one<{ slug: string; appearance: string }>(db, `SELECT target.slug, m.appearance FROM catalog_group_members m
    JOIN products source ON source.id = m.source_product_id JOIN products target ON target.id = m.target_product_id
    JOIN categories c ON c.id = target.category_id WHERE source.slug = ? AND target.active = 1 AND target.demo = 0 AND c.active = 1`, slug);
}

export function createCatalogRouter(db: DatabaseSync, includeDemoProducts: boolean) {
  const router = Router();
  router.use(createContactSettingsRouter(db));
  router.get('/store-contact', (_req, res) => {
    const facebook = process.env.STORE_FACEBOOK_URL?.trim();
    let facebookUrl: string | undefined;
    if (facebook) {
      try {
        const url = new URL(facebook);
        if (url.protocol === 'https:' && ['facebook.com', 'www.facebook.com', 'm.facebook.com', 'm.me'].includes(url.hostname)
          && !url.username && !url.password && url.pathname !== '/') facebookUrl = url.href;
      } catch { /* An invalid contact link is unavailable. */ }
    }
    res.set('Cache-Control', 'no-cache').json({ facebookUrl, wholesaleMessage: wholesaleContactMessage(db) });
  });
  router.get('/products', (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase().slice(0, 100) : '';
    const products = all<ProductRow>(db, publicProductQuery(includeDemoProducts) + ' ORDER BY p.featured DESC, p.id').map((row) => productView(db, row, req.query.view === 'summary'));
    res.json(query ? products.filter((product) => [product.name, product.description, product.type, product.category.name,
      ...product.collections.map((collection) => collection.name), ...product.variants.flatMap((variant) => [variant.brand, variant.color, variant.sku])]
      .some((value) => value.toLowerCase().includes(query))).slice(0, 8) : products);
  });
  router.get('/products/:slug', (req, res) => {
    const grouped = findGroupedSlug(db, req.params.slug);
    const product = findPublicProduct(db, grouped?.slug ?? req.params.slug, includeDemoProducts);
    if (!product) throw new HttpError(404, 'Product was not found.');
    res.json(product);
  });
  router.get('/categories', (_req, res) => res.json(all<Group>(db, 'SELECT id, slug, name, description FROM categories WHERE active = 1 ORDER BY name')));
  router.get('/collections', (_req, res) => res.json(all<Group>(db, 'SELECT id, slug, name, description FROM collections WHERE active = 1 ORDER BY name')));
  return router;
}
