/**
 * E12 · HU-151 · Derechos del titular (Ley 1581 de 2012 / habeas data):
 * portabilidad (exportar) y supresión (borrar) de los datos de un cliente.
 *
 * Exportar: perfil, direcciones, pedidos, favoritos, carrito guardado, reseñas,
 * avisos de stock, suscripción al boletín, carritos de recuperación y saldo a favor.
 *
 * Borrar = SUPRIMIR lo personal y CONSERVAR lo que la ley exige:
 *  - Se borran: direcciones, favoritos, carrito, avisos de stock, boletín,
 *    carritos abandonados, pertenencia a segmentos VIP.
 *  - Se anonimizan: el cliente (nombre/teléfono/correo → marcador) y el nombre de
 *    sus reseñas (quedan como «Cliente», el contenido es del catálogo).
 *  - Se conservan intactos: pedidos (soporte contable/tributario y garantías) y
 *    movimientos de saldo a favor (registro financiero), desvinculados del correo
 *    original vía el cliente anonimizado.
 * Recibe el cliente de máquina (is_admin, RLS del tenant). Tolerante por tabla.
 */
import type { Db } from '../client'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>

export const PRIVACY_EXPORT_VERSION = 1
export const ERASE_CONFIRM_WORD = 'ELIMINAR'

/** Correo marcador tras anonimizar (único, no enrutable: dominio reservado `.invalid`). PURO. */
export function anonymizedEmail(customerId: string): string {
  return `borrado+${customerId.replace(/[^a-z0-9-]/gi, '').slice(0, 36)}@anonimo.invalid`
}

/** ¿El cliente ya fue anonimizado? PURO. */
export function isAnonymized(email: string | null | undefined): boolean {
  return !!email && /@anonimo\.invalid$/.test(email)
}

/** Confirmación explícita del usuario (palabra exacta, sin distinguir mayúsculas). PURO. */
export function isEraseConfirmed(word: unknown): boolean {
  return typeof word === 'string' && word.trim().toUpperCase() === ERASE_CONFIRM_WORD
}

async function rows(q: Promise<{ data: unknown; error: unknown }>): Promise<Row[]> {
  try { const { data, error } = await q; return error ? [] : ((data ?? []) as Row[]) } catch { return [] }
}

export interface PrivacyExport {
  kind: 'merkiai.customer-data'
  version: number
  generated_at: string
  customer: Row | null
  addresses: Row[]
  orders: Row[]
  wishlist: Row[]
  cart: Row[]
  reviews: Row[]
  stock_notifications: Row[]
  newsletter: Row[]
  abandoned_carts: Row[]
  store_credit: Row[]
  /** HU-167 · movimientos de puntos. */
  loyalty: Row[]
  /** HU-527 · historial de consentimiento de comunicación (vacío sin la migración 137). */
  communication_consents: Row[]
}

/** Copia legible por máquina (JSON) de los datos del cliente. */
export async function exportCustomerData(db: Db, customerId: string, email: string, now = new Date()): Promise<PrivacyExport> {
  const mail = email.trim().toLowerCase()
  const [customer, addresses, orders, wishlist, cart, reviews, stock, newsletter, carts, credit, loyalty, consents] = await Promise.all([
    rows(t(db).from('customers').select('id, email, name, phone, created_at').eq('id', customerId).limit(1)),
    rows(t(db).from('customer_addresses').select('*').eq('customer_id', customerId)),
    rows(t(db).from('orders').select('order_number, created_at, status, payment_status, payment_method, total, currency, items, customer_name, customer_email, customer_phone, shipping_addr, fulfillment_method').eq('customer_id', customerId).order('created_at', { ascending: false })),
    rows(t(db).from('wishlist_items').select('product_id, created_at').eq('customer_id', customerId)),
    rows(t(db).from('cart_items').select('product_name, variant_label, qty, created_at').eq('customer_id', customerId)),
    rows(t(db).from('product_reviews').select('product_id, author_name, rating, title, body, status, created_at').eq('customer_id', customerId)),
    rows(t(db).from('stock_notifications').select('variant_id, created_at, notified_at').eq('email', mail)),
    rows(t(db).from('newsletter_subscribers').select('email, active, subscribed_at').eq('email', mail)),
    rows(t(db).from('abandoned_carts').select('items, subtotal, currency, status, last_activity_at').eq('email', mail)),
    rows(t(db).from('store_credit_ledger').select('delta, reason, created_at').eq('customer_id', customerId)),
    rows(t(db).from('loyalty_ledger').select('delta, reason, note, created_at').eq('customer_id', customerId)),
    rows(t(db).from('customer_consents').select('channel, granted, source, created_at').eq('email', mail).order('created_at', { ascending: false })),
  ])
  return {
    kind: 'merkiai.customer-data', version: PRIVACY_EXPORT_VERSION, generated_at: now.toISOString(),
    customer: customer[0] ?? null, addresses, orders, wishlist, cart, reviews,
    stock_notifications: stock, newsletter, abandoned_carts: carts, store_credit: credit, loyalty,
    communication_consents: consents,
  }
}

export interface EraseResult { step: string; ok: boolean; error?: string }

/** Suprime/anonimiza los datos personales del cliente (ver cabecera). Idempotente. */
export async function eraseCustomerData(db: Db, customerId: string, email: string): Promise<EraseResult[]> {
  const mail = email.trim().toLowerCase()
  const out: EraseResult[] = []
  const run = async (step: string, q: () => Promise<{ error: { message: string } | null }>) => {
    try { const { error } = await q(); out.push(error ? { step, ok: false, error: error.message } : { step, ok: true }) }
    catch (e) { out.push({ step, ok: false, error: e instanceof Error ? e.message : String(e) }) }
  }
  await run('addresses', () => t(db).from('customer_addresses').delete().eq('customer_id', customerId))
  await run('wishlist', () => t(db).from('wishlist_items').delete().eq('customer_id', customerId))
  await run('cart', () => t(db).from('cart_items').delete().eq('customer_id', customerId))
  await run('segments', () => t(db).from('customer_segment_members').delete().eq('customer_id', customerId))
  // HU-136 · eventos de comportamiento del cliente.
  await run('behavior_events', () => t(db).from('behavior_events').delete().eq('customer_id', customerId))
  await run('stock_notifications', () => t(db).from('stock_notifications').delete().eq('email', mail))
  await run('newsletter', () => t(db).from('newsletter_subscribers').delete().eq('email', mail))
  await run('abandoned_carts', () => t(db).from('abandoned_carts').delete().eq('email', mail))
  // HU-527 · historial de consentimiento (sin la migración 137 el paso queda con error y no bloquea).
  await run('communication_consents', () => t(db).from('customer_consents').delete().eq('email', mail))
  await run('reviews', () => t(db).from('product_reviews').update({ author_name: 'Cliente' }).eq('customer_id', customerId))
  await run('customer', () => t(db).from('customers')
    .update({ email: anonymizedEmail(customerId), name: null, phone: null, stack_id: null, updated_at: new Date().toISOString() })
    .eq('id', customerId))
  return out
}
