import { createHash } from 'node:crypto'
import { imageSource, productInformation, productInformationInput } from '../catalog/product-information.ts'
import { saveVariantPhoto, variantPhotos } from '../catalog/variant-photo.ts'
import { fillNamedSwatch, generatePhotoVariants, generateVariants, generationInput, photoVariantInput } from './variant-generator.ts'
import { Router } from 'express'
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import { z } from 'zod'
import { hashPassword, requireRoles } from '../auth/auth.ts'
import { emailContact } from '../auth/contact.ts'
import { audit, HttpError, run, transaction } from '../db.ts'
import { getOrder } from '../commerce/orders.ts'
import { changeStock } from '../commerce/stock.ts'
import { catalogPreviewAction, publishCatalogPreview, seedCatalogDrafts, unassignedCatalogSize } from '../seed-catalog-drafts.ts'
import { id, money, optionalText, parsePatch, quantity, record, requestKey, rowJson, shortText, sku, slug, uniqueVariants } from './backoffice-utils.ts'
import type { Row } from './backoffice-utils.ts'

const categoryInput = z.object({
  name: shortText, slug, description: optionalText, active: z.boolean().default(true),
})
const productInput = categoryInput.extend({
  categoryId: id,
  information: productInformationInput.optional(),
  productType: shortText.default('apparel'),
  boxSizes: z.string().trim().max(40)
    .refine(value => value === '' || value.split(',').every(size => /^(?:[2-9]|1[0-2])$/.test(size.trim())), 'Enter box sizes from 2 to 12, separated by commas.')
    .transform(value => [...new Set(value.split(',').map(size => size.trim()).filter(Boolean))].join(','))
    .default(''),
  active: z.boolean().default(false),
  fabric: optionalText,
  care: optionalText,
  highlights: z.string().trim().max(2_000).default(''),
  fitNotes: optionalText,
  sizeGuide: z.string().max(4_000).default(''),
  images: z.array(z.object({ src: imageSource, alt: shortText, kind: z.enum(['product', 'packaging']).optional(), color: z.string().trim().max(160).nullable().optional(), brand: z.string().trim().max(160).optional(), colors: z.array(shortText).optional() })).max(200).default([]),
  featured: z.boolean().default(false),
  demo: z.boolean().default(false),
  collectionIds: z.array(id).max(30).default([]),
})
const productWithVariantSetup = productInput.extend({ variantSetup: generationInput.optional(), photoVariantSetup: photoVariantInput.optional(), autoSlug: z.boolean().optional() })
const hexSwatch = z.string().trim().regex(/^#[0-9a-f]{6}$/i, 'Use a six-digit hex colour.').nullable().optional()
const variantInput = z.object({
  productId: id, sku, color: shortText, brand: optionalText, size: shortText, swatchBody: hexSwatch, swatchBand: hexSwatch,
  packSize: quantity.default(1), image: imageSource.nullable().optional(), price: money, active: z.boolean().default(true),
})
const locationInput = z.object({
  code: sku, name: shortText, lowStockThreshold: z.number().int().min(0).max(10_000).default(5),
  active: z.boolean().default(true),
})
const supplierInput = z.object({
  name: shortText, contactName: z.string().trim().max(160).default(''),
  email: z.union([z.email().max(254), z.literal('')]).default(''),
  phone: z.string().trim().max(24).default(''), notes: optionalText, active: z.boolean().default(true),
})
const purchaseInput = z.object({
  supplierId: id, locationId: id, note: optionalText,
  items: z.array(z.object({ variantId: id, quantity, unitCost: money })).min(1).max(100),
})
const receiptInput = z.object({
  items: z.array(z.object({ variantId: id, quantity })).min(1).max(100),
})
const adjustmentInput = z.object({
  variantId: id, locationId: id,
  delta: z.number().int().min(-10_000).max(10_000).refine(value => value !== 0),
  expectedOnHand: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
  reason: shortText,
})
const roles = ['admin', 'inventory', 'orders', 'finance', 'marketing', 'customer'] as const
const userInput = z.object({ role: z.enum(roles).optional(), active: z.boolean().optional() })
const staffInput = z.object({
  name: z.string().trim().min(2).max(100), email: emailContact, password: z.string().min(12).max(128),
  role: z.enum(roles).exclude(['customer']),
})

function productDetails(db: DatabaseSync, row: Row) {
  const availability = db.prepare(`SELECT c.active AS categoryActive,
    EXISTS (SELECT 1 FROM variants WHERE product_id = ? AND active = 1) AS hasVariant,
    EXISTS (SELECT 1 FROM audit_log WHERE entity = 'product' AND entity_id = ? AND action = ?) AS hasPreview
    FROM categories c WHERE c.id = ?`).get(Number(row.id), String(row.id), catalogPreviewAction, Number(row.category_id))
  const storefrontStatus = row.demo ? 'Demo' : !row.active ? 'Draft' : !availability?.categoryActive ? 'Category inactive'
    : availability.hasVariant ? 'Published' : availability.hasPreview ? 'Preview' : 'No active variants'
  return {
    ...rowJson(row),
    id: Number(row.id),
    storefrontStatus,
    information: productInformation(row),
    images: JSON.parse(String(row.images)),
    collectionIds: db.prepare('SELECT collection_id FROM product_collections WHERE product_id = ? ORDER BY collection_id').all(Number(row.id))
      .map(link => Number(link.collection_id)),
  }
}

function purchaseDetails(db: DatabaseSync, row: Row) {
  const items = db.prepare(`
    SELECT i.*, v.sku, p.name AS product_name FROM purchase_order_items i
    JOIN variants v ON v.id = i.variant_id JOIN products p ON p.id = v.product_id
    WHERE purchase_order_id = ? ORDER BY i.id
  `).all(Number(row.id)).map(rowJson)
  return { ...rowJson(row), items }
}

function column(key: string) {
  return key.replace(/[A-Z]/g, letter => '_' + letter.toLowerCase())
}

function sqlValue(value: unknown): SQLInputValue {
  if (typeof value === 'boolean') return Number(value)
  if (typeof value === 'string' || typeof value === 'number' || value === null) return value
  return JSON.stringify(value)
}

function saveRecord(db: DatabaseSync, table: string, values: Record<string, unknown>, entityId?: number) {
  const pairs = Object.entries(values).filter(([, value]) => value !== undefined)
  if (pairs.length === 0) {
    if (entityId) return entityId
    throw new HttpError(400, 'No values to save')
  }
  const columns = pairs.map(([key]) => column(key))
  const params = pairs.map(([, value]) => sqlValue(value))
  if (entityId) {
    run(db, `UPDATE ${table} SET ${columns.map(name => name + ' = ?').join(', ')} WHERE id = ?`, ...params, entityId)
    return entityId
  }
  return Number(run(db, `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`, ...params).lastInsertRowid)
}

const inventorySql = `
  SELECT s.variant_id, s.location_id, v.sku, v.color, v.size, v.pack_size,
         p.name AS product_name, l.name AS location, l.low_stock_threshold,
         s.on_hand, s.reserved, s.on_hand - s.reserved AS available
  FROM stock s JOIN variants v ON v.id = s.variant_id
  JOIN products p ON p.id = v.product_id JOIN locations l ON l.id = s.location_id
`
const currentInventorySql = inventorySql + ' WHERE v.removed = 0 ORDER BY p.name, v.sku, l.name'
const movementSql = `
  SELECT m.*, v.sku, l.name AS location, u.name AS actor
  FROM stock_movements m JOIN variants v ON v.id = m.variant_id
  JOIN locations l ON l.id = m.location_id LEFT JOIN users u ON u.id = m.actor_id
`
const paidSql = `
  SELECT o.id, o.code, o.channel, o.status, o.payment_method, o.payment_status, o.total,
         o.created_at, o.customer_name, o.email,
         COALESCE(SUM(CASE WHEN e.kind = 'collect' THEN e.amount ELSE -e.amount END), 0) AS paid
  FROM orders o LEFT JOIN payment_events e ON e.order_id = o.id
`
const reportSql = {
  sales: paidSql + ' GROUP BY o.id ORDER BY o.id DESC',
  inventory: currentInventorySql,
  wholesale: paidSql + " WHERE o.channel = 'wholesale' GROUP BY o.id ORDER BY o.id DESC",
  // A refund reduces net collection without recreating the original debt.
  receivables: paidSql + " WHERE o.payment_status = 'pending' AND o.status NOT IN ('cancelled','expired','returned') GROUP BY o.id HAVING o.total > paid ORDER BY o.id DESC",
}
const reportType = z.enum(['sales', 'inventory', 'wholesale', 'receivables'])
const reportColumns = {
  sales: ['code', 'channel', 'status', 'paymentMethod', 'paymentStatus', 'total', 'paid', 'createdAt', 'customerName', 'email'],
  inventory: ['sku', 'productName', 'color', 'size', 'packSize', 'location', 'onHand', 'reserved', 'available', 'lowStockThreshold'],
  wholesale: ['code', 'status', 'paymentMethod', 'paymentStatus', 'total', 'paid', 'createdAt', 'customerName', 'email'],
  receivables: ['code', 'channel', 'status', 'paymentMethod', 'total', 'paid', 'balance', 'createdAt', 'customerName', 'email'],
}
function csvValue(value: unknown) {
  if (typeof value === 'number') return String(value)
  const cell = String(value ?? '')
  const safeCell = /^\s*[=+\-@]/.test(cell) || /^[\t\r\n]/.test(cell) ? "'" + cell : cell
  return '"' + safeCell.replaceAll('"', '""') + '"'
}

export function createBackofficeRouter(db: DatabaseSync) {
  const router = Router()
  const catalogStaff = requireRoles('admin', 'inventory', 'marketing')
  const inventoryStaff = requireRoles('admin', 'inventory')
  const stockReaders = requireRoles('admin', 'inventory', 'orders')
  const orderReaders = requireRoles('admin', 'orders', 'finance')
  const administrator = requireRoles('admin')
  const staff = requireRoles('admin', 'inventory', 'orders', 'finance', 'marketing')

  router.post('/admin/products/:id/variants/generate', inventoryStaff, (req, res) => {
    res.json(generateVariants(db, id.parse(req.params.id), req.user!.id, generationInput.parse(req.body)))
  })

  router.post('/admin/products/import-photographed-drafts', inventoryStaff, (req, res) => {
    const created = seedCatalogDrafts(db, req.user!.id)
    res.json({ created })
  })
  router.post('/admin/products/publish-catalog-preview', inventoryStaff, (req, res) => {
    res.json(publishCatalogPreview(db, req.user!.id))
  })
  router.post('/admin/variants/remove', inventoryStaff, (req, res) => {
    const { ids } = z.object({ ids: z.array(id).min(1).max(1000) }).parse(req.body)
    const selected = [...new Set(ids)]
    const removed = transaction(db, () => {
      const update = db.prepare('UPDATE variants SET active = 0, removed = 1 WHERE id = ? AND removed = 0')
      for (const variantId of selected) {
        record(db, 'variants', variantId)
        if (update.run(variantId).changes) {
          audit(db, { actorId: req.user!.id, action: 'remove', entity: 'variants', entityId: variantId })
        }
      }
      return selected.length
    })
    res.json({ removed })
  })

  router.post('/admin/variants/permanent-delete', inventoryStaff, (req, res) => {
    const { ids } = z.object({ ids: z.array(id).min(1).max(1000) }).parse(req.body)
    const result = transaction(db, () => {
      const deleted: number[] = []
      const blocked: { sku: string; reason: string }[] = []
      const hasStock = db.prepare('SELECT 1 FROM stock WHERE variant_id = ? AND (on_hand > 0 OR reserved > 0)')
      const removeBalance = db.prepare('DELETE FROM stock WHERE variant_id = ?')
      const removeVariant = db.prepare('DELETE FROM variants WHERE id = ?')
      for (const variantId of new Set(ids)) {
        const variant = db.prepare('SELECT sku FROM variants WHERE id = ?').get(variantId)
        if (!variant) continue
        const sku = String(variant.sku)
        if (hasStock.get(variantId)) {
          blocked.push({ sku, reason: 'Stock on hand or reserved' })
          continue
        }
        try {
          transaction(db, () => {
            removeBalance.run(variantId)
            removeVariant.run(variantId)
            audit(db, { actorId: req.user!.id, action: 'permanent_delete', entity: 'variants', entityId: variantId, details: { sku } })
          })
          deleted.push(variantId)
        } catch (error) {
          if (!(error instanceof Error) || !error.message.includes('FOREIGN KEY constraint failed')) throw error
          blocked.push({ sku, reason: 'Linked order, stock history, or catalog record' })
        }
      }
      return { deleted, blocked }
    })
    res.json(result)
  })

  const resourceRoutes = [
    { route: 'categories', table: 'categories', schema: categoryInput, read: catalogStaff, write: catalogStaff },
    { route: 'collections', table: 'collections', schema: categoryInput, read: catalogStaff, write: catalogStaff },
    { route: 'products', table: 'products', schema: productInput, read: catalogStaff, write: catalogStaff },
    { route: 'variants', table: 'variants', schema: variantInput, read: staff, write: inventoryStaff },
    { route: 'locations', table: 'locations', schema: locationInput, read: stockReaders, write: inventoryStaff },
    { route: 'suppliers', table: 'suppliers', schema: supplierInput, read: inventoryStaff, write: inventoryStaff },
  ] as const
  for (const { route, table, schema, read, write } of resourceRoutes) {
    function output(row: Row) {
      if (table === 'products') return productDetails(db, row)
      if (table === 'variants') {
        const swatch = db.prepare('SELECT swatch_body, swatch_band FROM product_swatches WHERE product_id = ? AND color = ?').get(Number(row.product_id), String(row.color))
        return { ...rowJson(row), image: variantPhotos(db, Number(row.product_id)).get(String(row.color)) ?? null, ...(swatch ? rowJson(swatch) : {}) }
      }
      return rowJson(row)
    }
    function save(data: Record<string, unknown>, actorId: number, entityId?: number) {
      return transaction(db, () => {
        const existing = entityId ? record(db, table, entityId) : null
        if (table === 'variants' && existing?.removed) throw new HttpError(404, 'Variant not found')
        const { collectionIds, swatchBody, swatchBand, variantSetup, photoVariantSetup, autoSlug, image, ...values } = data
        if (table === 'products' && !entityId && autoSlug) {
          const base = String(values.slug)
          const taken = db.prepare('SELECT 1 FROM products WHERE slug = ?')
          for (let serial = 2; taken.get(String(values.slug)); serial++) {
            const suffix = `-${serial}`
            values.slug = base.slice(0, 100 - suffix.length).replace(/-+$/, '') + suffix
          }
        }
        if (table === 'products' && existing?.slug === 'boxer' && values.slug && values.slug !== 'boxer') {
          throw new HttpError(409, 'The Boxer product URL is fixed.')
        }
        if (table === 'products' && entityId && values.active && db.prepare('SELECT 1 FROM catalog_group_members WHERE source_product_id = ?').get(entityId)) {
          throw new HttpError(409, 'This colourway belongs to a grouped product. Publish the grouped product instead.')
        }
        if (table === 'locations' && entityId && values.active === false && db.prepare(
          'SELECT 1 FROM stock WHERE location_id = ? AND (on_hand > 0 OR reserved > 0) LIMIT 1',
        ).get(entityId)) throw new HttpError(409, 'Move all stock out before disabling this location')
        if (table === 'variants' && existing && values.productId && existing.product_id !== values.productId) {
          throw new HttpError(409, 'An existing SKU cannot move to a different product')
        }
        if (table === 'variants' && Boolean(values.active ?? existing?.active) && (values.size ?? existing?.size) === unassignedCatalogSize) {
          throw new HttpError(409, 'Enter the actual size before activating this SKU')
        }
        if (table === 'variants') {
          const product = record(db, 'products', Number(values.productId ?? existing?.product_id))
          if (product.slug === 'boxer') {
            values.packSize = 3
            values.price = 49_900
            const brand = String(values.brand ?? existing?.brand ?? '').trim()
            if (!brand) throw new HttpError(400, 'Enter a brand for this boxer option.')
            const color = String(values.color ?? existing?.color ?? '').replace(/^.*? · /, '')
            if (!color) throw new HttpError(400, 'Enter a colour for this boxer option.')
            values.color = `${brand} · ${color}`
            values.brand = brand
          }
        }
        const saved = saveRecord(db, table, values, entityId)
        if (table === 'products' && Array.isArray(collectionIds)) {
          run(db, 'DELETE FROM product_collections WHERE product_id = ?', saved)
          for (const collectionId of new Set(collectionIds as number[])) {
            run(db, 'INSERT INTO product_collections (product_id, collection_id) VALUES (?, ?)', saved, collectionId)
          }
        }
        if (table === 'products' && variantSetup) {
          generateVariants(db, saved, actorId, generationInput.parse(variantSetup))
        }
        if (table === 'products' && photoVariantSetup) {
          generatePhotoVariants(db, saved, actorId, photoVariantInput.parse(photoVariantSetup))
        }
        if (table === 'variants' && (swatchBody !== undefined || swatchBand !== undefined)) {
          const variant = record(db, table, saved)
          const productId = Number(variant.product_id)
          const color = String(variant.color)
          const current = db.prepare('SELECT swatch_body, swatch_band FROM product_swatches WHERE product_id = ? AND color = ?').get(productId, color)
          run(db, `INSERT INTO product_swatches (product_id, color, swatch_body, swatch_band) VALUES (?, ?, ?, ?)
            ON CONFLICT (product_id, color) DO UPDATE SET swatch_body = excluded.swatch_body, swatch_band = excluded.swatch_band`,
          productId, color, (swatchBody === undefined ? current?.swatch_body ?? null : swatchBody) as string | null,
          (swatchBand === undefined ? current?.swatch_band ?? null : swatchBand) as string | null)
        }
        const savedRow = record(db, table, saved)
        if (table === 'variants') {
          const productId = Number(savedRow.product_id)
          const color = String(savedRow.color)
          fillNamedSwatch(db, productId, color)
          if (typeof image === 'string' || image === null) saveVariantPhoto(db, productId, color, String(savedRow.brand), image)
        }
        audit(db, { actorId, action: entityId ? 'update' : 'create', entity: route, entityId: saved, details: data })
        return output(savedRow)
      })
    }
    router.get(`/admin/${route}`, read, (req, res) => {
      if (table === 'variants') {
        const productId = req.query.productId === undefined ? null : id.parse(req.query.productId)
        const removed = req.query.removed === '1'
        if (removed && !['admin', 'inventory'].includes(req.user!.role)) throw new HttpError(403, 'Not permitted to view removed variants')
        const rows = db.prepare(`SELECT v.*, ps.product_id AS swatch_product_id, ps.swatch_body, ps.swatch_band
          FROM variants v LEFT JOIN product_swatches ps ON ps.product_id = v.product_id AND ps.color = v.color
          WHERE v.removed = ? AND ${productId === null ? 'v.product_id NOT IN (SELECT source_product_id FROM catalog_group_members)' : 'v.product_id = ?'}
          ORDER BY v.id DESC`).all(Number(removed), ...(productId === null ? [] : [productId]))
        const photosByProduct = new Map<number, Map<string, string>>()
        return res.json(rows.map(row => {
          const id = Number(row.product_id)
          let photos = photosByProduct.get(id)
          if (!photos) {
            photos = variantPhotos(db, id)
            photosByProduct.set(id, photos)
          }
          const { swatch_product_id, swatch_body, swatch_band, ...variant } = row
          return { ...rowJson(variant), image: photos.get(String(row.color)) ?? null,
            ...(swatch_product_id === null ? {} : { swatchBody: swatch_body, swatchBand: swatch_band }) }
        }))
      }
      const visible = table === 'products' ? ' WHERE id NOT IN (SELECT source_product_id FROM catalog_group_members)' : ''
      res.json(db.prepare(`SELECT * FROM ${table}${visible} ORDER BY id DESC`).all().map(output))
    })
    router.get(`/admin/${route}/:id`, read, (req, res) => {
      const row = record(db, table, id.parse(req.params.id))
      if (table === 'variants' && row.removed) throw new HttpError(404, 'Variant not found')
      res.json(output(row))
    })
    function authorizeVariantSetup(data: Record<string, unknown>, role: string) {
      if ((data.variantSetup || data.photoVariantSetup) && !['admin', 'inventory'].includes(role)) {
        throw new HttpError(403, 'You do not have access to create variants.')
      }
    }
    const writeSchema = table === 'products' ? productWithVariantSetup : schema
    router.post(`/admin/${route}`, write, (req, res) => {
      const data = writeSchema.parse(req.body)
      const actor = req.user!
      authorizeVariantSetup(data, actor.role)
      if (table !== 'products' || !req.get('Idempotency-Key')) {
        res.status(201).json(save(data, actor.id))
        return
      }
      const key = requestKey(req)
      const fingerprint = createHash('sha256').update(JSON.stringify(data)).digest('hex')
      const result = transaction(db, () => {
        const previous = db.prepare('SELECT fingerprint, product_id FROM product_create_requests WHERE actor_id = ? AND request_key = ?')
          .get(actor.id, key)
        if (previous) {
          if (previous.fingerprint !== fingerprint) throw new HttpError(409, 'This product upload key was already used for different details.')
          return productDetails(db, record(db, 'products', Number(previous.product_id)))
        }
        const product = save(data, actor.id)
        run(db, 'INSERT INTO product_create_requests (actor_id, request_key, fingerprint, product_id) VALUES (?, ?, ?, ?)',
          actor.id, key, fingerprint, Number(product.id))
        return product
      })
      res.status(201).json(result)
    })
    {
      const bulkSchemas = {
        products: productInput.pick({ categoryId: true, productType: true, fabric: true, care: true, sizeGuide: true, active: true }),
        variants: variantInput.pick({ color: true, size: true, packSize: true, price: true, active: true, swatchBody: true, swatchBand: true }),
        categories: categoryInput.pick({ description: true, active: true }),
        collections: categoryInput.pick({ description: true, active: true }),
        locations: locationInput.pick({ lowStockThreshold: true, active: true }),
        suppliers: supplierInput.pick({ contactName: true, email: true, phone: true, notes: true, active: true }),
      };
      const changes = bulkSchemas[table];
      const bulkInput = z.object({ ids: z.array(id).min(1).max(1000), changes: z.record(z.string(), z.unknown()) })
      router.patch(`/admin/${route}/bulk`, write, (req, res) => {
        const input = bulkInput.parse(req.body)
        const data = parsePatch<z.ZodRawShape>(changes, input.changes)
        const ids = [...new Set(input.ids)]
        try {
          transaction(db, () => {
            for (const entityId of ids) {
              if (table === 'variants' && data.packSize !== undefined) {
                const variant = record(db, 'variants', entityId)
                if (variant.pack_size !== data.packSize && db.prepare(
                  'SELECT 1 FROM stock WHERE variant_id = ? AND (on_hand > 0 OR reserved > 0) LIMIT 1',
                ).get(entityId)) throw new HttpError(409, `SKU ${variant.sku}: move its stock out before changing pack size.`)
              }
              save(data, req.user!.id, entityId)
            }
          })
        } catch (error) {
          if (error instanceof Error && error.message.includes('UNIQUE constraint failed')) {
            throw new HttpError(409, table === 'variants' ? 'This edit would create duplicate colour, size and pack combinations. Refine the selection and try again.' : 'This edit conflicts with an existing record.')
          }
          throw error
        }
        res.json({ updated: ids.length })
      })
    }
    router.patch(`/admin/${route}/:id`, write, (req, res) => {
      const data = parsePatch<z.ZodRawShape>(writeSchema, req.body)
      authorizeVariantSetup(data, req.user!.role)
      res.json(save(data, req.user!.id, id.parse(req.params.id)))
    })
  }

  router.get('/admin/purchase-orders', inventoryStaff, (_req, res) => {
    res.json(db.prepare(`
      SELECT po.*, s.name AS supplier, l.name AS location FROM purchase_orders po
      JOIN suppliers s ON s.id = po.supplier_id JOIN locations l ON l.id = po.location_id ORDER BY po.id DESC
    `).all().map(row => purchaseDetails(db, row)))
  })
  router.get('/admin/purchase-orders/:id', inventoryStaff, (req, res) => {
    res.json(purchaseDetails(db, record(db, 'purchase_orders', id.parse(req.params.id))))
  })
  router.post('/admin/purchase-orders', inventoryStaff, (req, res) => {
    const input = purchaseInput.parse(req.body)
    uniqueVariants(input.items)
    const actorId = req.user!.id
    const purchase = transaction(db, () => {
      if (!record(db, 'suppliers', input.supplierId).active || !record(db, 'locations', input.locationId).active) {
        throw new HttpError(409, 'Supplier and receiving location must be active')
      }
      const purchaseId = Number(run(db, 'INSERT INTO purchase_orders (supplier_id, location_id, note, created_by) VALUES (?, ?, ?, ?)',
        input.supplierId, input.locationId, input.note, actorId).lastInsertRowid)
      for (const item of input.items) {
        if (!record(db, 'variants', item.variantId).active) throw new HttpError(409, 'A purchase item is inactive')
        run(db, 'INSERT INTO purchase_order_items (purchase_order_id, variant_id, quantity, unit_cost) VALUES (?, ?, ?, ?)',
          purchaseId, item.variantId, item.quantity, item.unitCost)
      }
      audit(db, { actorId, action: 'create', entity: 'purchase_order', entityId: purchaseId, details: input })
      return purchaseDetails(db, record(db, 'purchase_orders', purchaseId))
    })
    res.status(201).json(purchase)
  })
  router.post('/admin/purchase-orders/:id/receive', inventoryStaff, (req, res) => {
    const purchaseId = id.parse(req.params.id)
    const { items } = receiptInput.parse(req.body)
    uniqueVariants(items)
    items.sort((a, b) => a.variantId - b.variantId)
    const actorId = req.user!.id
    const key = requestKey(req)
    const inputJson = JSON.stringify(items)
    res.json(transaction(db, () => {
      const purchase = record(db, 'purchase_orders', purchaseId)
      const receipt = db.prepare('SELECT input_json FROM purchase_receipts WHERE purchase_order_id = ? AND request_key = ?').get(purchaseId, key)
      if (receipt) {
        if (receipt.input_json !== inputJson) throw new HttpError(409, 'Idempotency key is already used for a different receipt')
        return purchaseDetails(db, purchase)
      }
      if (purchase.status !== 'open' && purchase.status !== 'partial') throw new HttpError(409, 'Purchase order cannot receive stock')
      const locationId = Number(purchase.location_id)
      if (!record(db, 'locations', locationId).active) throw new HttpError(409, 'Receiving location is inactive')
      for (const { variantId, quantity: amount } of items) {
        const line = db.prepare('SELECT * FROM purchase_order_items WHERE purchase_order_id = ? AND variant_id = ?').get(purchaseId, variantId)
        if (!line || Number(line.received) + amount > Number(line.quantity)) {
          throw new HttpError(409, 'Receipt exceeds the remaining purchase quantity')
        }
        run(db, 'UPDATE purchase_order_items SET received = received + ? WHERE id = ?', amount, Number(line.id))
        changeStock(db, { actorId, variantId, locationId, onHandDelta: amount, reservedDelta: 0, reason: `purchase_receipt:${purchaseId}` })
      }
      const partial = db.prepare('SELECT 1 FROM purchase_order_items WHERE purchase_order_id = ? AND received < quantity LIMIT 1').get(purchaseId)
      run(db, 'UPDATE purchase_orders SET status = ? WHERE id = ?', partial ? 'partial' : 'received', purchaseId)
      run(db, 'INSERT INTO purchase_receipts (purchase_order_id, request_key, input_json, created_by) VALUES (?, ?, ?, ?)', purchaseId, key, inputJson, actorId)
      audit(db, { actorId, action: 'receive', entity: 'purchase_order', entityId: purchaseId, details: { items } })
      return purchaseDetails(db, record(db, 'purchase_orders', purchaseId))
    }))
  })
  router.post('/admin/purchase-orders/:id/cancel', inventoryStaff, (req, res) => {
    const purchaseId = id.parse(req.params.id)
    res.json(transaction(db, () => {
      const purchase = record(db, 'purchase_orders', purchaseId)
      if (purchase.status === 'received') throw new HttpError(409, 'A received purchase order cannot be cancelled')
      if (purchase.status !== 'cancelled') {
        run(db, "UPDATE purchase_orders SET status = 'cancelled' WHERE id = ?", purchaseId)
        audit(db, { actorId: req.user!.id, action: 'cancel', entity: 'purchase_order', entityId: purchaseId })
      }
      return purchaseDetails(db, record(db, 'purchase_orders', purchaseId))
    }))
  })

  router.get('/admin/inventory', stockReaders, (_req, res) => {
    res.json(db.prepare(currentInventorySql).all().map(rowJson))
  })
  router.get('/admin/low-stock', stockReaders, (_req, res) => {
    res.json(db.prepare(`
      SELECT v.id AS variant_id, l.id AS location_id, v.sku, v.color, v.size, v.pack_size, p.name AS product_name,
             l.name AS location, l.low_stock_threshold, COALESCE(s.on_hand, 0) AS on_hand, COALESCE(s.reserved, 0) AS reserved,
             COALESCE(s.on_hand - s.reserved, 0) AS available
      FROM variants v JOIN products p ON p.id = v.product_id CROSS JOIN locations l
      LEFT JOIN stock s ON s.variant_id = v.id AND s.location_id = l.id
      WHERE l.active = 1 AND v.active = 1 AND p.active = 1 AND COALESCE(s.on_hand - s.reserved, 0) <= l.low_stock_threshold
      ORDER BY available, v.sku, l.name
    `).all().map(rowJson))
  })
  router.get('/admin/stock-movements', inventoryStaff, (_req, res) => {
    res.json(db.prepare(movementSql + ' ORDER BY m.id DESC LIMIT 500').all().map(rowJson))
  })
  router.post('/admin/inventory/adjust', inventoryStaff, (req, res) => {
    const input = adjustmentInput.parse(req.body)
    const key = requestKey(req)
    const actorId = req.user!.id
    const inputJson = JSON.stringify(input)
    res.json(transaction(db, () => {
      const existing = db.prepare('SELECT * FROM stock_adjustments WHERE request_key = ?').get(key)
      if (existing) {
        if (existing.input_json !== inputJson) throw new HttpError(409, 'Idempotency key is already used for a different adjustment')
        return rowJson(record(db, 'stock_movements', Number(existing.movement_id)))
      }
      if (!record(db, 'locations', input.locationId).active) throw new HttpError(409, 'Stock location is inactive')
      record(db, 'variants', input.variantId)
      if (input.expectedOnHand !== undefined) {
        const balance = db.prepare('SELECT on_hand FROM stock WHERE variant_id = ? AND location_id = ?').get(input.variantId, input.locationId)
        if (Number(balance?.on_hand ?? 0) !== input.expectedOnHand) {
          throw new HttpError(409, 'Stock changed since this row was loaded. Refresh inventory and try again.')
        }
      }
      changeStock(db, { actorId, variantId: input.variantId, locationId: input.locationId, onHandDelta: input.delta, reservedDelta: 0, reason: input.reason })
      const movement = db.prepare('SELECT * FROM stock_movements WHERE variant_id = ? AND location_id = ? ORDER BY id DESC LIMIT 1')
        .get(input.variantId, input.locationId)
      if (!movement) throw new Error('Expected a stock movement for the adjustment')
      run(db, 'INSERT INTO stock_adjustments (request_key, input_json, movement_id) VALUES (?, ?, ?)', key, inputJson, Number(movement.id))
      audit(db, { actorId, action: 'adjust', entity: 'stock', entityId: movement.id as number, details: input })
      return rowJson(movement)
    }))
  })

  router.get('/admin/orders', orderReaders, (_req, res) => {
    res.json(db.prepare(paidSql + ' GROUP BY o.id ORDER BY o.id DESC LIMIT 500').all().map(rowJson))
  })
  router.get('/admin/orders/:id', orderReaders, (req, res) => {
    res.json(getOrder(db, id.parse(req.params.id)))
  })
  router.get('/admin/orders/:id/invoice', orderReaders, (req, res) => {
    const order = getOrder(db, id.parse(req.params.id))
    res.json({ ...order, invoiceNumber: order.code, currency: 'BDT' })
  })
  router.get('/admin/customers', orderReaders, (_req, res) => {
    res.json(db.prepare(`
      WITH matched_orders AS (
        SELECT o.*, COALESCE(o.customer_id, u.id) AS account_id
        FROM orders o LEFT JOIN users u ON o.customer_id IS NULL AND u.role = 'customer'
        AND u.email = NULLIF(o.email, '')
      )
      SELECT u.id, u.email, u.phone, u.name, u.active, COUNT(o.id) AS order_count,
             COALESCE(SUM(o.total), 0) AS order_total, MAX(o.created_at) AS last_order_at
      FROM users u LEFT JOIN matched_orders o ON o.account_id = u.id WHERE u.role = 'customer' GROUP BY u.id
      UNION ALL
      SELECT NULL, MAX(NULLIF(o.email, '')), MAX(o.phone), MAX(o.customer_name), 1, COUNT(*), SUM(o.total), MAX(o.created_at)
      FROM matched_orders o WHERE o.account_id IS NULL GROUP BY COALESCE(NULLIF(lower(o.email), ''), o.phone)
      ORDER BY last_order_at DESC
    `).all().map(rowJson))
  })
  router.get('/admin/customers/:id', orderReaders, (req, res) => {
    const customerId = id.parse(req.params.id)
    const customer = db.prepare(`SELECT id, name, email, phone, active, created_at FROM users
      WHERE role = 'customer' AND id = ?`).get(customerId)
    if (!customer) throw new HttpError(404, 'Customer was not found')
    const orders = db.prepare(`SELECT code, channel, status, payment_status, total, created_at
      FROM orders WHERE customer_id = ? OR (customer_id IS NULL AND NULLIF(email, '') = ?)
      ORDER BY id DESC LIMIT 50`).all(customerId, customer.email ?? null).map(rowJson)
    res.json({ ...rowJson(customer), recentOrders: orders })
  })
  router.get('/admin/users', administrator, (_req, res) => {
    res.json(db.prepare('SELECT id, email, phone, name, role, active, created_at FROM users ORDER BY id DESC').all().map(rowJson))
  })
  router.post('/admin/users', administrator, (req, res) => {
    const input = staffInput.parse(req.body)
    const passwordHash = hashPassword(input.password)
    const staff = transaction(db, () => {
      if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(input.email)) {
        throw new HttpError(409, 'An account already uses that email.')
      }
      const staffId = Number(run(db, 'INSERT INTO users (email,name,password_hash,role) VALUES (?, ?, ?, ?)',
        input.email, input.name, passwordHash, input.role).lastInsertRowid)
      audit(db, { actorId: req.user!.id, action: 'create_staff', entity: 'user', entityId: staffId, details: { role: input.role } })
      return { id: staffId, email: input.email, name: input.name, role: input.role, active: true }
    })
    res.status(201).json(staff)
  })
  router.patch('/admin/users/:id', administrator, (req, res) => {
    const targetId = id.parse(req.params.id)
    const values = userInput.parse(req.body)
    const actorId = req.user!.id
    res.json(transaction(db, () => {
      const target = record(db, 'users', targetId)
      if (targetId === actorId && (values.role && values.role !== 'admin' || values.active === false)) {
        throw new HttpError(409, 'You cannot remove your own administrator access')
      }
      if (values.role && values.role !== 'customer' && target.role === 'customer'
          && (!target.email || !String(target.password_hash).startsWith('scrypt:'))) {
        throw new HttpError(409, 'Staff access requires an email and password sign-in.')
      }
      if (values.role && values.role !== target.role || values.active === false) {
        run(db, 'DELETE FROM sessions WHERE user_id = ?', targetId)
      }
      saveRecord(db, 'users', values, targetId)
      audit(db, { actorId, action: 'permissions_update', entity: 'user', entityId: targetId, details: { priorRole: target.role, ...values } })
      return rowJson(db.prepare('SELECT id, email, name, role, active, created_at FROM users WHERE id = ?').get(targetId)!)
    }))
  })
  router.get('/admin/audit', administrator, (_req, res) => {
    res.json(db.prepare(`
      SELECT a.*, u.name AS actor FROM audit_log a LEFT JOIN users u ON a.actor_id = u.id ORDER BY a.id DESC LIMIT 500
    `).all().map(row => ({ ...rowJson(row), details: JSON.parse(String(row.details)) })))
  })
  router.get('/admin/dashboard', staff, (req, res) => {
    const role = req.user!.role
    const summary: Record<string, number | string> = { role }
    if (['admin', 'orders', 'finance'].includes(role)) {
      const orders = db.prepare(`
        SELECT COUNT(*) AS total_orders, SUM(status IN ('placed','processing')) AS open_orders,
               SUM(channel = 'wholesale') AS wholesale_orders,
               SUM(CASE WHEN status NOT IN ('cancelled','expired','returned') THEN total ELSE 0 END) AS booked_sales
        FROM orders
      `).get()!
      summary.totalOrders = Number(orders.total_orders ?? 0)
      summary.openOrders = Number(orders.open_orders ?? 0)
      summary.wholesaleOrders = Number(orders.wholesale_orders ?? 0)
      summary.bookedSales = Number(orders.booked_sales ?? 0)
    }
    if (['admin', 'finance'].includes(role)) {
      const payments = db.prepare("SELECT SUM(CASE WHEN kind = 'collect' THEN amount ELSE -amount END) AS net_collected FROM payment_events").get()!
      summary.netCollected = Number(payments.net_collected ?? 0)
      summary.receivables = db.prepare(reportSql.receivables).all().reduce((sum, row) => sum + Number(row.total) - Number(row.paid), 0)
    }
    if (['admin', 'inventory'].includes(role)) {
      const balances = db.prepare(`
        SELECT v.removed AS removed, SUM(s.on_hand) AS on_hand, SUM(s.reserved) AS reserved
        FROM stock s JOIN variants v ON v.id = s.variant_id
        GROUP BY v.removed
      `).all()
      const inventory = balances.find(row => row.removed === 0)
      const removed = balances.find(row => row.removed === 1)
      summary.unitsOnHand = Number(inventory?.on_hand ?? 0)
      summary.unitsReserved = Number(inventory?.reserved ?? 0)
      if (removed?.on_hand) summary.removedUnitsOnHand = Number(removed.on_hand)
      if (removed?.reserved) summary.removedUnitsReserved = Number(removed.reserved)
      summary.openPurchaseOrders = Number(db.prepare("SELECT COUNT(*) AS count FROM purchase_orders WHERE status IN ('open','partial')").get()!.count)
    }
    if (['admin', 'marketing'].includes(role)) {
      const now = new Date().toISOString()
      summary.activeCampaigns = Number(db.prepare(`
        SELECT COUNT(*) AS count FROM banners WHERE status = 'published'
        AND (starts_at IS NULL OR starts_at <= ?) AND (ends_at IS NULL OR ends_at > ?)
      `).get(now, now)!.count)
      summary.discountRedemptions = Number(db.prepare('SELECT SUM(redeemed) AS count FROM discounts').get()!.count ?? 0)
    }
    res.json(summary)
  })
  router.get('/admin/reports/:report', staff, (req, res) => {
    const path = String(req.params.report)
    const csv = path.endsWith('.csv')
    const parsed = reportType.safeParse(path.replace(/\.csv$/, ''))
    if (!parsed.success) throw new HttpError(404, 'Report not found')
    const name = parsed.data
    const access = {
      sales: ['admin', 'finance', 'orders'], inventory: ['admin', 'inventory'],
      wholesale: ['admin', 'finance', 'orders'], receivables: ['admin', 'finance'],
    }
    if (!access[name].includes(req.user!.role)) throw new HttpError(403, 'Not permitted to access this report')
    const rows = db.prepare(reportSql[name]).all().map(row => {
      const result = rowJson(row)
      if (name === 'receivables') result.balance = Number(row.total) - Number(row.paid)
      return result
    })
    if (!csv) {
      res.json(rows)
      return
    }
    const columns = reportColumns[name]
    const data = [columns.join(','), ...rows.map(row => columns.map(key => csvValue(row[key])).join(','))].join('\r\n')
    res.set('Content-Disposition', `attachment; filename="comfort-skin-${name}.csv"`).type('text/csv').send(data + '\r\n')
  })
  return router
}
