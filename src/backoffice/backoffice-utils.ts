import type { Request } from 'express'
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite'
import { z } from 'zod'
import { HttpError } from '../db.ts'

export type Row = Record<string, SQLOutputValue>
export const id = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER)
export const money = z.number().int().min(0).max(100_000_000_00)
export const quantity = z.number().int().positive().max(10_000)
export const shortText = z.string().trim().min(1).max(160)
export const optionalText = z.string().trim().max(1_000).default('')
export const dateTime = z.iso.datetime({ offset: true }).transform(value => new Date(value).toISOString())
export const sku = z.string().trim().min(1).max(80).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/)
export const slug = z.string().trim().min(1).max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)

export function record(db: DatabaseSync, table: string, idValue: number): Row {
  const row = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(idValue)
  if (!row) throw new HttpError(404, 'Record not found')
  return row
}

export function rowJson(row: Row) {
  const parsed: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(row)) {
    const name = key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase())
    parsed[name] = ['active', 'featured', 'demo', 'restock'].includes(name) ? Boolean(value) : value
  }
  return parsed
}

export function requestKey(req: Request) {
  const parsed = z.string().min(8).max(128).regex(/^[a-zA-Z0-9_.:-]+$/).safeParse(req.get('Idempotency-Key'))
  if (!parsed.success) throw new HttpError(400, 'Provide a valid Idempotency-Key header')
  return parsed.data
}

export function uniqueVariants<T extends { variantId: number }>(items: T[]) {
  if (new Set(items.map(item => item.variantId)).size !== items.length) {
    throw new HttpError(400, 'Each SKU may appear once')
  }
}

export function assertWindow(startsAt: string | null, endsAt: string | null) {
  if (startsAt && endsAt && startsAt >= endsAt) throw new HttpError(400, 'End time must be later than the start time')
}

export function parsePatch<S extends z.ZodRawShape>(schema: z.ZodObject<S>, body: unknown): Partial<z.output<z.ZodObject<S>>> {
  const parsed = schema.partial().parse(body)
  return Object.fromEntries(Object.entries(parsed).filter(([key]) => Object.hasOwn(body as object, key))) as Partial<z.output<z.ZodObject<S>>>
}
