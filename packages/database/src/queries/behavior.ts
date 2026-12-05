/**
 * HU-136 · Eventos de comportamiento de la tienda (migración e17/101).
 *
 * Datos mínimos y sin datos personales: tipo, producto/categoría, búsqueda
 * normalizada (se descarta si parece contener correo, teléfono o documento),
 * sesión anónima y, si inició sesión, el id interno del cliente.
 * Todo es best-effort: medir nunca rompe la tienda.
 */
import type { Db } from '../client'
import { findOrderByNumber } from './orders'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any

export const BEHAVIOR_EVENTS = ['view', 'search', 'add_to_cart', 'purchase'] as const
export type BehaviorEventType = (typeof BEHAVIOR_EVENTS)[number]
export const MAX_EVENTS_PER_BATCH = 10

export interface BehaviorEventInput {
  type: BehaviorEventType
  productId?: number | null
  categoryId?: number | null
  query?: string | null
  quantity?: number | null
  /** HU-140 · clic en una recomendación (grupo A/B). */
  ref?: 'rec:personal' | 'rec:popular' | null
}

export interface BehaviorEventRow {
  tenant_id: string
  session_id: string
  customer_id: string | null
  event: BehaviorEventType
  product_id: number | null
  category_id: number | null
  query: string | null
  quantity: number | null
  value: number | null
  ref: string | null
}

const SESSION_RE = /^[A-Za-z0-9_-]{16,64}$/
export function isValidSessionId(s: unknown): s is string {
  return typeof s === 'string' && SESSION_RE.test(s)
}

const posInt = (v: unknown): number | null => {
  const n = Number(v)
  return Number.isInteger(n) && n > 0 && n < 2 ** 53 ? n : null
}

/** Búsqueda normalizada; null si parece contener datos personales. PURO. */
export function sanitizeSearchQuery(q: unknown): string | null {
  if (typeof q !== 'string') return null
  const s = q.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 120)
  if (s.length < 2) return null
  if (/@/.test(s) || /\d{6,}/.test(s.replace(/[\s.-]/g, ''))) return null
  return s
}

/** Valida un evento del navegador (lista cerrada, ids enteros). PURO. */
export function sanitizeBehaviorEvent(raw: unknown): BehaviorEventInput | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const type = r.type as BehaviorEventType
  if (!BEHAVIOR_EVENTS.includes(type) || type === 'purchase') return null // la compra la confirma el servidor
  const productId = posInt(r.productId)
  const categoryId = posInt(r.categoryId)
  if (type === 'search') {
    const query = sanitizeSearchQuery(r.query)
    return query ? { type, query } : null
  }
  if (!productId) return null
  const qty = posInt(r.quantity)
  const ref = type === 'view' && (r.ref === 'rec:personal' || r.ref === 'rec:popular') ? r.ref : null
  return { type, productId, categoryId, quantity: type === 'add_to_cart' ? Math.min(qty ?? 1, 999) : null, ...(ref ? { ref } : {}) }
}

export async function recordBehaviorEvents(db: Db, tenantId: string, sessionId: string, customerId: string | null, events: BehaviorEventInput[]): Promise<number> {
  const rows: BehaviorEventRow[] = events.slice(0, MAX_EVENTS_PER_BATCH).map((e) => ({
    tenant_id: tenantId, session_id: sessionId, customer_id: customerId, event: e.type,
    product_id: e.productId ?? null, category_id: e.categoryId ?? null, query: e.query ?? null,
    quantity: e.quantity ?? null, value: null, ref: e.ref ?? null,
  }))
  if (!rows.length) return 0
  try {
    const { error } = await t(db).from('behavior_events').insert(rows)
    return error ? 0 : rows.length
  } catch {
    return 0
  }
}

/**
 * Compra confirmada por el SERVIDOR: solo pedidos aprobados de la tienda y
 * recientes (24 h). Una fila por producto; idempotente (índice único por pedido).
 */
export async function recordPurchaseEvents(db: Db, tenantId: string, sessionId: string, orderNumber: string, now = Date.now()): Promise<number> {
  try {
    const { data } = await findOrderByNumber(orderNumber, db, { tenantId, columns: 'order_number, payment_status, items, customer_id, created_at' })
    const o = data as unknown as { payment_status?: string; items?: Array<{ variant_id?: number; qty?: number; price?: number }>; customer_id?: string | null; created_at?: string } | null
    if (!o || o.payment_status !== 'approved') return 0
    if (o.created_at && now - Date.parse(o.created_at) > 24 * 3600_000) return 0
    const items = (o.items ?? []).filter((i) => posInt(i.variant_id))
    if (!items.length) return 0
    const { data: vars } = await t(db).from('product_variants').select('id, product_id').in('id', items.map((i) => i.variant_id))
    const productOf = new Map<number, number>(((vars ?? []) as Array<{ id: number; product_id: number }>).map((v) => [v.id, v.product_id]))
    const byProduct = new Map<number, { qty: number; value: number }>()
    for (const i of items) {
      const pid = productOf.get(i.variant_id!)
      if (!pid) continue
      const cur = byProduct.get(pid) ?? { qty: 0, value: 0 }
      const qty = Math.max(1, Number(i.qty) || 1)
      byProduct.set(pid, { qty: cur.qty + qty, value: cur.value + qty * (Number(i.price) || 0) })
    }
    const rows: BehaviorEventRow[] = [...byProduct].map(([pid, v]) => ({
      tenant_id: tenantId, session_id: sessionId, customer_id: o.customer_id ?? null, event: 'purchase',
      product_id: pid, category_id: null, query: null, quantity: v.qty, value: v.value, ref: orderNumber,
    }))
    if (!rows.length) return 0
    const { error } = await t(db).from('behavior_events').upsert(rows, { onConflict: 'tenant_id,ref,product_id', ignoreDuplicates: true })
    return error ? 0 : rows.length
  } catch {
    return 0
  }
}

/** AC-3 · asocia los eventos anónimos de la sesión al cliente que inició sesión. */
export async function mergeSessionEvents(db: Db, tenantId: string, sessionId: string, customerId: string): Promise<void> {
  try {
    await t(db).from('behavior_events').update({ customer_id: customerId })
      .eq('tenant_id', tenantId).eq('session_id', sessionId).is('customer_id', null)
  } catch { /* best-effort */ }
}

/** HU-138a AC-3 · últimos productos vistos en la sesión (para dar continuidad al asistente). */
export async function recentViewedProductIds(db: Db, tenantId: string, sessionId: string, limit = 5): Promise<number[]> {
  try {
    const { data } = await t(db).from('behavior_events').select('product_id')
      .eq('tenant_id', tenantId).eq('session_id', sessionId).eq('event', 'view')
      .order('created_at', { ascending: false }).limit(30)
    const ids: number[] = []
    for (const r of (data ?? []) as Array<{ product_id: number | null }>) {
      if (r.product_id && !ids.includes(r.product_id)) ids.push(r.product_id)
      if (ids.length >= limit) break
    }
    return ids
  } catch {
    return []
  }
}
