/**
 * HU-109 · Recuperación de carrito abandonado.
 *
 * Flujo: el checkout envía una foto del carrito cuando el comprador ya dio su
 * correo (`saveCartSnapshot`) → un barrido horario busca los carritos sin
 * actividad más allá del umbral de la tienda y sin pedido (`listCartsToRemind`)
 * → se envía UN recordatorio con enlace de recuperación (`markCartReminded`) →
 * al comprar se marca recuperado (`markCartRecovered`); desde el correo se puede
 * dar de baja (`optOutCart`). Reciben el cliente de máquina/panel (RLS is_admin).
 */
import { randomBytes } from 'node:crypto'
import type { Db } from '../client'

export type AbandonedCartStatus = 'open' | 'reminded' | 'recovered' | 'opted_out' | 'expired'

export interface CartSnapshotItem {
  variantId: number
  productId?: number | null
  bundleId?: number | null
  productSlug?: string | null
  productName: string
  variantLabel?: string | null
  price: number
  qty: number
  imageUrl?: string | null
}

export interface AbandonedCart {
  id: string
  tenantId: string
  email: string
  customerName: string | null
  items: CartSnapshotItem[]
  subtotal: number
  currency: string
  locale: string | null
  token: string
  status: AbandonedCartStatus
  lastActivityAt: string
  remindedAt: string | null
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any
const MAX_ITEMS = 50
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/

// ── Puras ─────────────────────────────────────────────────────────────────────

/** Token opaco para el enlace de recuperación (no adivinable). */
export function newCartToken(): string {
  return randomBytes(24).toString('base64url')
}

export function isValidCartEmail(email: unknown): email is string {
  return typeof email === 'string' && email.length <= 254 && EMAIL_RE.test(email.trim())
}

/** Normaliza y acota los ítems que llegan del navegador (nunca se confía en ellos para cobrar). PURO. */
export function sanitizeCartItems(raw: unknown): CartSnapshotItem[] {
  if (!Array.isArray(raw)) return []
  const out: CartSnapshotItem[] = []
  for (const r of raw.slice(0, MAX_ITEMS)) {
    if (!r || typeof r !== 'object') continue
    const o = r as Record<string, unknown>
    const variantId = Number(o.variantId)
    const qty = Math.floor(Number(o.qty))
    const price = Number(o.price)
    const name = typeof o.productName === 'string' ? o.productName.slice(0, 200) : ''
    if (!Number.isFinite(variantId) || !name || !(qty > 0) || !(price >= 0)) continue
    out.push({
      variantId,
      productId: Number.isFinite(Number(o.productId)) ? Number(o.productId) : null,
      bundleId: Number.isFinite(Number(o.bundleId)) ? Number(o.bundleId) : null,
      productSlug: typeof o.productSlug === 'string' ? o.productSlug.slice(0, 200) : null,
      productName: name,
      variantLabel: typeof o.variantLabel === 'string' ? o.variantLabel.slice(0, 120) : null,
      price,
      qty: Math.min(qty, 999),
      imageUrl: typeof o.imageUrl === 'string' && /^https?:\/\//.test(o.imageUrl) ? o.imageUrl.slice(0, 500) : null,
    })
  }
  return out
}

export function cartSubtotal(items: CartSnapshotItem[]): number {
  return Math.round(items.reduce((s, i) => s + i.price * i.qty, 0) * 100) / 100
}

/** ¿Toca recordar? Abierto, con ítems y sin actividad desde hace `delayHours`. PURO. */
export function shouldRemind(cart: Pick<AbandonedCart, 'status' | 'lastActivityAt' | 'items'>, delayHours: number, now = new Date()): boolean {
  if (cart.status !== 'open' || cart.items.length === 0) return false
  return now.getTime() - new Date(cart.lastActivityAt).getTime() >= delayHours * 3_600_000
}

/** Resumen corto para el correo ("Producto A (x2), Producto B y 3 más"). PURO. */
export function cartItemsSummary(items: CartSnapshotItem[], max = 3): string {
  const parts = items.slice(0, max).map((i) => `${i.productName}${i.variantLabel ? ` · ${i.variantLabel}` : ''}${i.qty > 1 ? ` (x${i.qty})` : ''}`)
  const rest = items.length - max
  return rest > 0 ? `${parts.join(', ')} y ${rest} más` : parts.join(', ')
}

function toModel(r: Record<string, unknown>): AbandonedCart {
  return {
    id: r.id as string,
    tenantId: r.tenant_id as string,
    email: r.email as string,
    customerName: (r.customer_name as string | null) ?? null,
    items: (r.items as CartSnapshotItem[]) ?? [],
    subtotal: Number(r.subtotal ?? 0),
    currency: (r.currency as string) ?? 'COP',
    locale: (r.locale as string | null) ?? null,
    token: r.token as string,
    status: r.status as AbandonedCartStatus,
    lastActivityAt: r.last_activity_at as string,
    remindedAt: (r.reminded_at as string | null) ?? null,
  }
}

// ── Datos ─────────────────────────────────────────────────────────────────────

/**
 * Guarda (o actualiza) la foto del carrito vivo de un correo. Un carrito vacío
 * cierra el vivo como `expired`. Un cambio de carrito reabre el recordatorio
 * (status `open`, actividad = ahora). Devuelve `null` si no hay nada que guardar.
 */
export async function saveCartSnapshot(
  db: Db,
  tenantId: string,
  input: { email: string; items: CartSnapshotItem[]; currency?: string; locale?: string | null; customerName?: string | null },
): Promise<AbandonedCart | null> {
  const email = input.email.trim().toLowerCase()
  const { data: live } = await t(db).from('abandoned_carts').select('*')
    .eq('tenant_id', tenantId).eq('email', email).in('status', ['open', 'reminded']).maybeSingle()
  const now = new Date().toISOString()

  if (input.items.length === 0) {
    if (live) await t(db).from('abandoned_carts').update({ status: 'expired', updated_at: now }).eq('id', live.id)
    return null
  }
  const row = {
    items: input.items, subtotal: cartSubtotal(input.items), currency: input.currency ?? 'COP',
    locale: input.locale ?? null, customer_name: input.customerName ?? null,
    status: 'open', last_activity_at: now, updated_at: now,
  }
  if (live) {
    const { data, error } = await t(db).from('abandoned_carts').update(row).eq('id', live.id).select('*').single()
    if (error) throw error
    return toModel(data)
  }
  const { data, error } = await t(db).from('abandoned_carts')
    .insert({ ...row, tenant_id: tenantId, email, token: newCartToken() }).select('*').single()
  if (error) throw error
  return toModel(data)
}

/** Marca recuperado el carrito vivo del correo al crearse el pedido. */
export async function markCartRecovered(db: Db, tenantId: string, email: string, orderNumber: string): Promise<void> {
  await t(db).from('abandoned_carts')
    .update({ status: 'recovered', recovered_at: new Date().toISOString(), recovered_order: orderNumber, updated_at: new Date().toISOString() })
    .eq('tenant_id', tenantId).eq('email', email.trim().toLowerCase()).in('status', ['open', 'reminded'])
}

/** Carritos abiertos sin actividad desde hace `delayHours` (para recordar). */
export async function listCartsToRemind(db: Db, delayHours: number, now = new Date(), limit = 200): Promise<AbandonedCart[]> {
  const before = new Date(now.getTime() - delayHours * 3_600_000).toISOString()
  const { data } = await t(db).from('abandoned_carts').select('*')
    .eq('status', 'open').lte('last_activity_at', before).order('last_activity_at', { ascending: true }).limit(limit)
  return ((data ?? []) as Record<string, unknown>[]).map(toModel).filter((c) => shouldRemind(c, delayHours, now))
}

export async function markCartReminded(db: Db, id: string): Promise<void> {
  await t(db).from('abandoned_carts').update({ status: 'reminded', reminded_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', id).eq('status', 'open')
}

/** Carrito por token (enlace del correo). Solo vivos o ya recordados. */
export async function getCartByToken(db: Db, token: string): Promise<AbandonedCart | null> {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return null
  const { data } = await t(db).from('abandoned_carts').select('*').eq('token', token).maybeSingle()
  return data ? toModel(data) : null
}

/** Baja de recordatorios desde el enlace del correo. */
export async function optOutCart(db: Db, token: string): Promise<boolean> {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return false
  const { data } = await t(db).from('abandoned_carts').update({ status: 'opted_out', updated_at: new Date().toISOString() })
    .eq('token', token).in('status', ['open', 'reminded']).select('id')
  return Array.isArray(data) && data.length > 0
}

/** Tenants con carritos abiertos (descubrimiento del barrido en la BD compartida). */
export async function listTenantsWithOpenCarts(db: Db): Promise<string[]> {
  const { data, error } = await t(db).from('abandoned_carts').select('tenant_id').eq('status', 'open').limit(10000)
  if (error) throw new Error(`list_failed: ${error.message}`)
  return [...new Set(((data ?? []) as Array<{ tenant_id: string }>).map((r) => r.tenant_id))]
}

/** Cierra como `expired` los carritos sin actividad hace más de `days` días. */
export async function expireStaleCarts(db: Db, days = 30, now = new Date()): Promise<void> {
  const before = new Date(now.getTime() - days * 86_400_000).toISOString()
  await t(db).from('abandoned_carts').update({ status: 'expired', updated_at: now.toISOString() })
    .in('status', ['open', 'reminded']).lt('last_activity_at', before)
}
