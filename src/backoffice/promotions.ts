import express, { Router } from 'express'
import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { requireRoles } from '../auth/auth.ts'
import { audit, HttpError, run, transaction } from '../db.ts'
import { assertWindow, dateTime, id, money, parsePatch, record, rowJson, shortText } from './backoffice-utils.ts'
import type { Row } from './backoffice-utils.ts'

const placements = ['hero', 'announcement', 'collection', 'wholesale'] as const
const graphic = z.string().trim().max(1_000).refine(value =>
  value === '' || /^\/(?:media|api\/media)\/[\w./-]+$/.test(value) && !value.includes('..'),
)
const destination = z.string().trim().max(1_000).refine(value =>
  value === '' || /^\/(?![\\/])[^\s\\]*$/.test(value),
)
const bannerInput = z.object({
  placement: z.enum(placements),
  collectionId: id.nullable().default(null),
  headline: shortText,
  body: z.string().trim().max(1_000).default(''),
  cta: z.string().trim().max(100).default(''),
  destination: destination.default(''),
  desktopImage: graphic.default(''),
  mobileImage: graphic.default(''),
  alt: z.string().trim().max(250).default(''),
  startsAt: dateTime.nullable().default(null),
  endsAt: dateTime.nullable().default(null),
  priority: z.number().int().min(0).max(1_000).default(0),
})
const codeInput = z.string().trim().toUpperCase().min(2).max(40).regex(/^[A-Z0-9][A-Z0-9_-]*$/)
const discountInput = z.object({
  code: codeInput,
  kind: z.enum(['fixed', 'percent', 'free_shipping']),
  value: money.default(0),
  active: z.boolean().default(true),
  startsAt: dateTime.nullable().default(null),
  endsAt: dateTime.nullable().default(null),
  redemptionLimit: z.number().int().min(1).max(1_000_000).nullable().default(null),
  productIds: z.array(id).max(200).default([]),
  collectionIds: z.array(id).max(100).default([]),
})
const types = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' } as const
const maxImageBytes = 5 * 1024 * 1024

function banner(data: Row, now = new Date().toISOString()) {
  const effectiveStatus = data.status === 'published'
    ? typeof data.ends_at === 'string' && data.ends_at <= now ? 'expired'
      : typeof data.starts_at === 'string' && data.starts_at > now ? 'scheduled' : 'published'
    : data.status
  return { ...rowJson(data), effectiveStatus }
}

function bannerFields(row: Row) {
  return {
    placement: row.placement as typeof placements[number],
    collectionId: row.collection_id === null ? null : Number(row.collection_id),
    headline: String(row.headline), body: String(row.body), cta: String(row.cta),
    destination: String(row.destination), desktopImage: String(row.desktop_image), mobileImage: String(row.mobile_image),
    alt: String(row.alt), startsAt: row.starts_at as string | null, endsAt: row.ends_at as string | null, priority: Number(row.priority),
  }
}

function discount(db: DatabaseSync, row: Row) {
  return {
    ...rowJson(row),
    kind: Number(row.free_shipping) === 1 ? 'free_shipping' as const : row.kind as 'fixed' | 'percent',
    value: Number(row.free_shipping) === 1 ? 0 : Number(row.value),
    productIds: db.prepare('SELECT product_id FROM discount_products WHERE discount_id = ? ORDER BY product_id')
      .all(Number(row.id)).map(item => Number(item.product_id)),
    collectionIds: db.prepare('SELECT collection_id FROM discount_collections WHERE discount_id = ? ORDER BY collection_id')
      .all(Number(row.id)).map(item => Number(item.collection_id)),
  }
}

type DiscountLine = { productId: number; variantId: number; quantity: number; unitPrice: number }

export function resolveDiscount(db: DatabaseSync, rawCode: string | undefined, lines: DiscountLine[]) {
  if (!rawCode?.trim()) return undefined
  const code = codeInput.safeParse(rawCode)
  if (!code.success) throw new HttpError(400, 'Discount code is invalid')
  const now = new Date().toISOString()
  const row = db.prepare(`
    SELECT * FROM discounts WHERE code = ? AND active = 1
    AND (starts_at IS NULL OR starts_at <= ?) AND (ends_at IS NULL OR ends_at > ?)
    AND (redemption_limit IS NULL OR redeemed < redemption_limit)
  `).get(code.data, now, now)
  if (!row) throw new HttpError(409, 'Discount code has expired or is unavailable')
  const rule = discount(db, row)
  const allowedProduct = db.prepare(`
    SELECT 1 FROM product_collections pc JOIN discount_collections dc ON dc.collection_id = pc.collection_id
    WHERE pc.product_id = ? AND dc.discount_id = ? LIMIT 1
  `)
  const sourceProducts = db.prepare(
    'SELECT source_product_id AS id FROM variant_catalog_sources WHERE variant_id = ? UNION SELECT product_id AS id FROM catalog_variant_product_history WHERE variant_id = ?',
  )
  const unrestricted = rule.productIds.length === 0 && rule.collectionIds.length === 0
  const eligibleSubtotal = lines.reduce((subtotal, line) => {
    const lineTotal = line.quantity * line.unitPrice
    const matches = (productId: number) => rule.productIds.includes(productId) || allowedProduct.get(productId, Number(row.id))
    if (unrestricted || matches(line.productId)) return subtotal + lineTotal
    const sources = sourceProducts.all(line.variantId, line.variantId)
    return subtotal + (sources.some((source) => matches(Number(source.id))) ? lineTotal : 0)
  }, 0)
  if (eligibleSubtotal <= 0) throw new HttpError(400, 'Discount code does not apply to this order')
  const value = Number(row.value)
  const freeShipping = rule.kind === 'free_shipping'
  const amount = freeShipping ? 0 : row.kind === 'percent' ? Math.floor(eligibleSubtotal * value / 100) : Math.min(value, eligibleSubtotal)
  return { id: Number(row.id), amount, ...(freeShipping ? { freeShipping: true } : {}) }
}

export function consumeDiscount(db: DatabaseSync, discountId: number) {
  if (run(db, 'UPDATE discounts SET redeemed = redeemed + 1 WHERE id = ? AND (redemption_limit IS NULL OR redeemed < redemption_limit)', discountId).changes !== 1) {
    throw new HttpError(409, 'Discount redemption limit has been reached')
  }
}

function validSignature(data: Buffer, type: keyof typeof types) {
  if (type === 'image/png') return data.length >= 24 && data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    && data.toString('ascii', 12, 16) === 'IHDR'
  if (type === 'image/jpeg') return data.length >= 5 && data[0] === 255 && data[1] === 216 && data[2] === 255
    && data.at(-2) === 255 && data.at(-1) === 217
  return data.length >= 16 && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP'
    && ['VP8 ', 'VP8L', 'VP8X'].includes(data.toString('ascii', 12, 16))
}

export function createPromotionRouter(db: DatabaseSync, uploadDir = process.env.UPLOAD_DIR ?? './data/uploads') {
  const router = Router()
  const marketing = requireRoles('admin', 'marketing')
  const mediaStaff = requireRoles('admin', 'inventory', 'marketing')
  const uploads = resolve(uploadDir)
  const mediaData = (row: Row) => ({ ...rowJson(row), src: String(row.filename).startsWith('catalog/') ? `/${String(row.filename)}` : `/api/media/uploads/${String(row.filename)}` })
  const getBanner = (bannerId: number) => banner(record(db, 'banners', bannerId))

  router.get('/banners', (req, res) => {
    const filters = z.object({ placement: z.enum(placements).optional(), collectionId: id.optional() }).parse(req.query)
    const now = new Date().toISOString()
    const list = db.prepare(`
      SELECT * FROM banners WHERE status = 'published'
      AND (starts_at IS NULL OR starts_at <= ?) AND (ends_at IS NULL OR ends_at > ?)
      AND (? IS NULL OR placement = ?) AND (? IS NULL OR collection_id IS NULL OR collection_id = ?)
      ORDER BY priority DESC, id DESC
    `).all(now, now, filters.placement ?? null, filters.placement ?? null, filters.collectionId ?? null, filters.collectionId ?? null)
    res.json(list.map(row => banner(row, now)))
  })

  function saveBanner(values: z.output<typeof bannerInput>, actorId: number, bannerId?: number) {
    assertWindow(values.startsAt, values.endsAt)
    if (values.collectionId !== null) record(db, 'collections', values.collectionId)
    if (values.collectionId !== null && values.placement !== 'collection') throw new HttpError(400, 'Only collection banners can target a collection')
    const args = [values.placement, values.collectionId, values.headline, values.body, values.cta, values.destination,
      values.desktopImage, values.mobileImage, values.alt, values.startsAt, values.endsAt, values.priority, new Date().toISOString()]
    return transaction(db, () => {
      if (bannerId) {
        if (record(db, 'banners', bannerId).status === 'published') validatePublished(values)
        run(db, `UPDATE banners SET placement = ?, collection_id = ?, headline = ?, body = ?, cta = ?, destination = ?,
          desktop_image = ?, mobile_image = ?, alt = ?, starts_at = ?, ends_at = ?, priority = ?, updated_at = ? WHERE id = ?`, ...args, bannerId)
      } else {
        bannerId = Number(run(db, `INSERT INTO banners (placement, collection_id, headline, body, cta, destination, desktop_image,
          mobile_image, alt, starts_at, ends_at, priority, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, ...args).lastInsertRowid)
      }
      audit(db, { actorId, action: 'save', entity: 'banner', entityId: bannerId, details: values })
      return getBanner(bannerId)
    })
  }

  function validatePublished(values: z.output<typeof bannerInput>) {
    if (values.cta && !values.destination) throw new HttpError(400, 'CTA requires a destination')
    if (values.placement !== 'announcement' && (!values.desktopImage || !values.alt)) {
      throw new HttpError(400, 'An image and alt text are required to publish this banner')
    }
  }
  router.get('/admin/banners', marketing, (_req, res) => {
    res.json(db.prepare('SELECT * FROM banners ORDER BY priority DESC, id DESC').all().map(row => banner(row)))
  })
  router.post('/admin/banners', marketing, (req, res) => {
    res.status(201).json(saveBanner(bannerInput.parse(req.body), req.user!.id))
  })
  router.patch('/admin/banners/:id', marketing, (req, res) => {
    const bannerId = id.parse(req.params.id)
    const original = bannerFields(record(db, 'banners', bannerId))
    res.json(saveBanner({ ...original, ...parsePatch(bannerInput, req.body) }, req.user!.id, bannerId))
  })
  router.get('/admin/banners/:id/preview', marketing, (req, res) => {
    res.set('Cache-Control', 'no-store').json(getBanner(id.parse(req.params.id)))
  })
  for (const action of ['publish', 'unpublish'] as const) {
    router.post(`/admin/banners/:id/${action}`, marketing, (req, res) => {
      const bannerId = id.parse(req.params.id)
      res.json(transaction(db, () => {
        const current = record(db, 'banners', bannerId)
        if (action === 'publish') validatePublished(bannerFields(current))
        const status = action === 'publish' ? 'published' : 'unpublished'
        run(db, 'UPDATE banners SET status = ?, updated_at = ? WHERE id = ?', status, new Date().toISOString(), bannerId)
        audit(db, { actorId: req.user!.id, action, entity: 'banner', entityId: bannerId })
        return getBanner(bannerId)
      }))
    })
  }

  router.get('/admin/media', mediaStaff, (_req, res) => {
    res.json(db.prepare('SELECT * FROM campaign_media ORDER BY id DESC').all().map(mediaData))
  })
  router.post('/admin/media', mediaStaff, express.raw({ type: Object.keys(types), limit: maxImageBytes }), (req, res) => {
    const type = req.get('Content-Type')?.split(';')[0]?.trim() as keyof typeof types
    if (!Object.hasOwn(types, type) || !Buffer.isBuffer(req.body) || req.body.length > maxImageBytes || !validSignature(req.body, type)) {
      throw new HttpError(415, 'Upload a valid JPEG, PNG, or WebP image under 5 MB')
    }
    const filename = `${randomUUID()}.${types[type]}`
    const original = basename((req.get('X-Filename') ?? filename).replaceAll('\\', '/')).split('').filter(char => char.charCodeAt(0) >= 32).join('').slice(0, 250)
    const path = resolve(uploads, filename)
    mkdirSync(uploads, { recursive: true })
    writeFileSync(path, req.body, { flag: 'wx', mode: 0o600 })
    try {
      const data = transaction(db, () => {
        const mediaId = Number(run(db, 'INSERT INTO campaign_media (filename, original_name, mime_type, bytes, created_by) VALUES (?, ?, ?, ?, ?)',
          filename, original || filename, type, req.body.length, req.user!.id).lastInsertRowid)
        audit(db, { actorId: req.user!.id, action: 'upload', entity: 'campaign_media', entityId: mediaId })
        return mediaData(record(db, 'campaign_media', mediaId))
      })
      res.status(201).json(data)
    } catch (error) {
      rmSync(path, { force: true })
      throw error
    }
  })
  router.get('/media/uploads/:filename', (req, res) => {
    const filename = z.string().regex(/^[a-f0-9-]{36}\.(?:png|jpg|webp)$/).parse(req.params.filename)
    const media = db.prepare('SELECT mime_type FROM campaign_media WHERE filename = ?').get(filename)
    if (!media) throw new HttpError(404, 'Image not found')
    res.type(String(media.mime_type)).set('X-Content-Type-Options', 'nosniff')
      .sendFile(filename, { root: uploads, maxAge: '1d' })
  })

  function saveDiscount(values: z.output<typeof discountInput>, actorId: number, discountId?: number) {
    assertWindow(values.startsAt, values.endsAt)
    if (values.kind === 'percent' && values.value > 100) throw new HttpError(400, 'Percentage cannot exceed 100')
    const freeShipping = values.kind === 'free_shipping'
    if (!freeShipping && values.value <= 0) throw new HttpError(400, 'Enter a discount value greater than zero')
    // The original schema requires a positive item discount value. Shipping-only rules ignore it.
    const args = [values.code, freeShipping ? 'fixed' : values.kind, freeShipping ? 1 : values.value,
      Number(values.active), values.startsAt, values.endsAt, values.redemptionLimit, Number(freeShipping)]
    return transaction(db, () => {
      if (discountId) {
        run(db, `UPDATE discounts SET code = ?, kind = ?, value = ?, active = ?, starts_at = ?, ends_at = ?, redemption_limit = ?, free_shipping = ? WHERE id = ?`, ...args, discountId)
      } else {
        discountId = Number(run(db, `INSERT INTO discounts (code, kind, value, active, starts_at, ends_at, redemption_limit, free_shipping)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, ...args).lastInsertRowid)
      }
      run(db, 'DELETE FROM discount_products WHERE discount_id = ?', discountId)
      run(db, 'DELETE FROM discount_collections WHERE discount_id = ?', discountId)
      for (const productId of new Set(values.productIds)) run(db, 'INSERT INTO discount_products VALUES (?, ?)', discountId, productId)
      for (const collectionId of new Set(values.collectionIds)) run(db, 'INSERT INTO discount_collections VALUES (?, ?)', discountId, collectionId)
      audit(db, { actorId, action: 'save', entity: 'discount', entityId: discountId, details: values })
      return discount(db, record(db, 'discounts', discountId))
    })
  }
  router.get('/admin/discounts', marketing, (_req, res) => {
    res.json(db.prepare('SELECT * FROM discounts ORDER BY id DESC').all().map(row => discount(db, row)))
  })
  router.post('/admin/discounts', marketing, (req, res) => {
    res.status(201).json(saveDiscount(discountInput.parse(req.body), req.user!.id))
  })
  router.patch('/admin/discounts/:id', marketing, (req, res) => {
    const discountId = id.parse(req.params.id)
    const row = record(db, 'discounts', discountId)
    const eligibility = discount(db, row)
    const input: z.output<typeof discountInput> = {
      code: String(row.code), kind: eligibility.kind, value: eligibility.value, active: Boolean(row.active),
      startsAt: row.starts_at as string | null, endsAt: row.ends_at as string | null,
      redemptionLimit: row.redemption_limit === null ? null : Number(row.redemption_limit),
      productIds: eligibility.productIds, collectionIds: eligibility.collectionIds,
      ...parsePatch(discountInput, req.body),
    }
    res.json(saveDiscount(input, req.user!.id, discountId))
  })
  return router
}
