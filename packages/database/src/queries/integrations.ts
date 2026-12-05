/**
 * HU-165 · Webhooks salientes y API pública de lectura (migración e17/105).
 *
 * Webhooks:
 *  - Eventos versionados (AC-4) generados por triggers de la base (outbox).
 *  - Firma `Merkiai-Signature: t=<unix>,v1=<hex HMAC-SHA256(secret, "<t>.<body>")>`,
 *    igual al esquema que verificamos de Bold/Wompi (AC-1).
 *  - Entrega con reintentos y backoff (1 min, 5 min, 30 min, 2 h, 12 h; luego
 *    «dead») y registro por intento (AC-2).
 *  - Protección SSRF: solo https, sin IPs privadas/loopback ni puertos raros.
 * API pública:
 *  - Llaves `mk_<tenant>_<secreto>`: el tenant va en la llave (no hace falta
 *    service-role para resolverla); se guarda solo SHA-256 + prefijo (AC-3).
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto'
import type { Db } from '../client'
import { openCredentials, sealCredentials } from '../lib/secret-box'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any

export const WEBHOOK_API_VERSION = '2026-12'
export const WEBHOOK_EVENTS = {
  'order.created': 'Pedido creado (checkout, cotización convertida o panel).',
  'order.paid': 'Pago aprobado del pedido.',
  'order.status_changed': 'Cambio de estado del pedido (incluye previous_status).',
  'shipment.created': 'Guía de envío asignada (tracking_number).',
  'product.updated': 'Producto creado o modificado (precio, estado, datos).',
} as const
export type WebhookEvent = keyof typeof WEBHOOK_EVENTS
export const isWebhookEvent = (e: unknown): e is WebhookEvent => typeof e === 'string' && e in WEBHOOK_EVENTS

export const API_SCOPES = {
  'orders:read': 'Leer pedidos (incluye datos de contacto y envío del cliente).',
  'products:read': 'Leer productos, variantes, precios y stock.',
} as const
export type ApiScope = keyof typeof API_SCOPES

// ── Seguridad de destino (SSRF) ──────────────────────────────────────────────

const PRIVATE_V4 = [/^10\./, /^127\./, /^169\.254\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^0\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./]
export function isPrivateAddress(ip: string): boolean {
  const v = ip.toLowerCase()
  if (v.includes(':')) return v === '::1' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80') || v === '::' || v.startsWith('::ffff:') && isPrivateAddress(v.slice(7))
  return PRIVATE_V4.some((r) => r.test(v))
}

/** Valida la URL del destino (sintaxis). PURO. */
export function validateWebhookUrl(raw: string): { ok: true; url: string } | { ok: false; error: string } {
  let u: URL
  try { u = new URL(raw.trim()) } catch { return { ok: false, error: 'URL inválida' } }
  if (u.protocol !== 'https:') return { ok: false, error: 'La URL debe usar https' }
  if (u.username || u.password) return { ok: false, error: 'La URL no puede llevar usuario ni contraseña' }
  if (u.port && !['443', '8443'].includes(u.port)) return { ok: false, error: 'Puerto no permitido (usa 443 u 8443)' }
  const host = u.hostname.replace(/^\[|\]$/g, '')
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local')) return { ok: false, error: 'Destino interno no permitido' }
  if (/^[\d.]+$/.test(host) || host.includes(':')) { if (isPrivateAddress(host)) return { ok: false, error: 'Destino interno no permitido' } }
  return { ok: true, url: u.toString() }
}

// ── Firma ────────────────────────────────────────────────────────────────────

export function newWebhookSecret(): string { return `whsec_${randomBytes(24).toString('base64url')}` }

export function signWebhook(secret: string, body: string, timestamp: number): string {
  return `t=${timestamp},v1=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`
}

/** Verificación (para la documentación del integrador y pruebas). Tolerancia 5 min. PURO. */
export function verifyWebhookSignature(secret: string, body: string, header: string, nowSec = Math.floor(Date.now() / 1000), toleranceSec = 300): boolean {
  const parts = Object.fromEntries(header.split(',').map((p) => p.trim().split('=') as [string, string]))
  const ts = Number(parts.t)
  if (!Number.isFinite(ts) || Math.abs(nowSec - ts) > toleranceSec || !parts.v1) return false
  const expected = Buffer.from(createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex'))
  const got = Buffer.from(parts.v1)
  return expected.length === got.length && timingSafeEqual(expected, got)
}

// ── Destinos ─────────────────────────────────────────────────────────────────

export interface WebhookEndpoint { id: number; url: string; description: string | null; events: WebhookEvent[]; active: boolean; api_version: string; created_at: string }

export async function listWebhookEndpoints(db: Db, tenantId: string): Promise<WebhookEndpoint[]> {
  const { data } = await t(db).from('webhook_endpoints').select('id, url, description, events, active, api_version, created_at').eq('tenant_id', tenantId).order('created_at', { ascending: false })
  return (data ?? []) as WebhookEndpoint[]
}

export async function createWebhookEndpoint(db: Db, tenantId: string, input: { url: string; events: string[]; description?: string }): Promise<{ endpoint: WebhookEndpoint; secret: string }> {
  const v = validateWebhookUrl(input.url)
  if ('error' in v) throw new Error(v.error)
  const events = [...new Set(input.events.filter(isWebhookEvent))]
  if (!events.length) throw new Error('Elige al menos un evento')
  const secret = newWebhookSecret()
  const { data, error } = await t(db).from('webhook_endpoints')
    .insert({ tenant_id: tenantId, url: v.url, events, description: input.description?.slice(0, 200) ?? null, secret: sealCredentials({ secret }), api_version: WEBHOOK_API_VERSION })
    .select('id, url, description, events, active, api_version, created_at').single()
  if (error) throw new Error('No se pudo crear el webhook')
  return { endpoint: data as WebhookEndpoint, secret }
}

export async function updateWebhookEndpoint(db: Db, tenantId: string, id: number, patch: { events?: string[]; active?: boolean; description?: string }): Promise<void> {
  const upd: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if (patch.events) { const ev = [...new Set(patch.events.filter(isWebhookEvent))]; if (!ev.length) throw new Error('Elige al menos un evento'); upd.events = ev }
  if (typeof patch.active === 'boolean') upd.active = patch.active
  if (typeof patch.description === 'string') upd.description = patch.description.slice(0, 200)
  const { error } = await t(db).from('webhook_endpoints').update(upd).eq('tenant_id', tenantId).eq('id', id)
  if (error) throw new Error('No se pudo actualizar el webhook')
}

export async function rotateWebhookSecret(db: Db, tenantId: string, id: number): Promise<string> {
  const secret = newWebhookSecret()
  const { error } = await t(db).from('webhook_endpoints').update({ secret: sealCredentials({ secret }), updated_at: new Date().toISOString() }).eq('tenant_id', tenantId).eq('id', id)
  if (error) throw new Error('No se pudo rotar el secreto')
  return secret
}

export async function deleteWebhookEndpoint(db: Db, tenantId: string, id: number): Promise<void> {
  await t(db).from('webhook_endpoints').delete().eq('tenant_id', tenantId).eq('id', id)
}

/** Evento de prueba (`ping`) para un destino: se encola y se entrega en la próxima pasada. */
export async function enqueuePing(db: Db, tenantId: string, endpointId: number): Promise<void> {
  const { error } = await t(db).from('webhook_deliveries').insert({
    tenant_id: tenantId, endpoint_id: endpointId, event: 'ping',
    payload: { type: 'ping', api_version: WEBHOOK_API_VERSION, created_at: new Date().toISOString(), data: { object: { message: 'Prueba de Merkiai' } } },
  })
  if (error) throw new Error('No se pudo encolar la prueba')
}

// ── Entregas ─────────────────────────────────────────────────────────────────

export const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 3600_000, 12 * 3600_000]

/** Próximo estado tras un intento fallido. PURO. */
export function nextAttempt(attempts: number, now: number): { status: 'failed' | 'dead'; next: string | null } {
  const delay = RETRY_DELAYS_MS[attempts - 1]
  return delay === undefined ? { status: 'dead', next: null } : { status: 'failed', next: new Date(now + delay).toISOString() }
}

export interface DeliveryRow { id: number; endpoint_id: number; event: string; event_id: string; status: string; attempts: number; last_status: number | null; last_error: string | null; created_at: string; delivered_at: string | null; next_attempt_at: string }

export async function listWebhookDeliveries(db: Db, tenantId: string, opts: { endpointId?: number; limit?: number } = {}): Promise<DeliveryRow[]> {
  let q = t(db).from('webhook_deliveries').select('id, endpoint_id, event, event_id, status, attempts, last_status, last_error, created_at, delivered_at, next_attempt_at')
    .eq('tenant_id', tenantId).order('created_at', { ascending: false }).limit(opts.limit ?? 50)
  if (opts.endpointId) q = q.eq('endpoint_id', opts.endpointId)
  const { data } = await q
  return (data ?? []) as DeliveryRow[]
}

export async function redeliverWebhook(db: Db, tenantId: string, deliveryId: number): Promise<void> {
  await t(db).from('webhook_deliveries').update({ status: 'pending', next_attempt_at: new Date().toISOString() }).eq('tenant_id', tenantId).eq('id', deliveryId)
}

export interface DeliverDeps {
  fetch?: typeof fetch
  /** Resuelve el host a IPs (para bloquear destinos internos). */
  resolve?: (host: string) => Promise<string[]>
  now?: () => number
  timeoutMs?: number
}

async function defaultResolve(host: string): Promise<string[]> {
  const dns = await import('dns')
  const res = await dns.promises.lookup(host, { all: true })
  return res.map((r) => r.address)
}

/**
 * Entrega las notificaciones vencidas de una tienda (máx. `limit`). Nunca lanza.
 * Devuelve el resumen de la pasada.
 */
export async function deliverDueWebhooks(db: Db, tenantId: string, limit = 50, deps: DeliverDeps = {}): Promise<{ delivered: number; failed: number; dead: number }> {
  const doFetch = deps.fetch ?? fetch
  const resolve = deps.resolve ?? defaultResolve
  const now = deps.now ?? Date.now
  const sum = { delivered: 0, failed: 0, dead: 0 }
  const { data: due } = await t(db).from('webhook_deliveries')
    .select('id, endpoint_id, event, event_id, payload, attempts, endpoint:webhook_endpoints(url, secret, active)')
    .eq('tenant_id', tenantId).in('status', ['pending', 'failed']).lte('next_attempt_at', new Date(now()).toISOString())
    .order('next_attempt_at', { ascending: true }).limit(limit)
  for (const d of (due ?? []) as Array<{ id: number; event: string; event_id: string; payload: unknown; attempts: number; endpoint: { url: string; secret: unknown; active: boolean } | null }>) {
    const attempts = d.attempts + 1
    let status: 'delivered' | 'failed' | 'dead' = 'failed'
    let httpStatus: number | null = null
    let error: string | null = null
    try {
      if (!d.endpoint?.active) throw new Error('destino desactivado')
      const v = validateWebhookUrl(d.endpoint.url)
      if ('error' in v) throw new Error(v.error)
      const ips = await resolve(new URL(v.url).hostname)
      if (!ips.length || ips.some(isPrivateAddress)) throw new Error('el destino resuelve a una red interna')
      const secret = String(openCredentials(d.endpoint.secret).secret ?? '')
      const body = JSON.stringify({ id: d.event_id, ...(d.payload as object) })
      const ts = Math.floor(now() / 1000)
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), deps.timeoutMs ?? 10_000)
      try {
        const res = await doFetch(v.url, {
          method: 'POST', redirect: 'manual', signal: ctrl.signal,
          headers: { 'content-type': 'application/json', 'user-agent': 'Merkiai-Webhooks/1', 'merkiai-event': d.event, 'merkiai-delivery': d.event_id, 'merkiai-signature': signWebhook(secret, body, ts) },
          body,
        })
        httpStatus = res.status
        if (res.status >= 200 && res.status < 300) status = 'delivered'
        else error = `HTTP ${res.status}`
      } finally { clearTimeout(timer) }
    } catch (e) {
      error = (e as Error)?.name === 'AbortError' ? 'tiempo agotado' : ((e as Error)?.message ?? 'error').slice(0, 200)
    }
    const upd: Record<string, unknown> = { attempts, last_status: httpStatus, last_error: error }
    if (status === 'delivered') { upd.status = 'delivered'; upd.delivered_at = new Date(now()).toISOString(); sum.delivered++ }
    else {
      const n = nextAttempt(attempts, now())
      upd.status = n.status; if (n.next) upd.next_attempt_at = n.next
      if (n.status === 'dead') sum.dead++; else sum.failed++
    }
    await t(db).from('webhook_deliveries').update(upd).eq('id', d.id)
  }
  return sum
}

// ── API pública: llaves ──────────────────────────────────────────────────────

const hashKey = (key: string) => createHash('sha256').update(key).digest('hex')

/** Extrae el tenant de la llave `mk_<uuid sin guiones>_<secreto>`. PURO. */
export function tenantFromApiKey(key: string): string | null {
  const m = /^mk_([0-9a-f]{32})_[A-Za-z0-9_-]{32,}$/.exec(key.trim())
  if (!m) return null
  const h = m[1]
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

export interface ApiKeyRow { id: number; name: string; prefix: string; scopes: ApiScope[]; created_by: string | null; created_at: string; last_used_at: string | null; revoked_at: string | null }

export async function listApiKeys(db: Db, tenantId: string): Promise<ApiKeyRow[]> {
  const { data } = await t(db).from('api_keys').select('id, name, prefix, scopes, created_by, created_at, last_used_at, revoked_at').eq('tenant_id', tenantId).order('created_at', { ascending: false })
  return (data ?? []) as ApiKeyRow[]
}

export async function createApiKey(db: Db, tenantId: string, input: { name: string; scopes: string[]; createdBy: string }): Promise<{ key: string; record: ApiKeyRow }> {
  const scopes = [...new Set(input.scopes.filter((s): s is ApiScope => s in API_SCOPES))]
  if (!scopes.length) throw new Error('Elige al menos un permiso')
  const name = input.name.trim().slice(0, 80)
  if (!name) throw new Error('Ponle un nombre a la llave')
  const key = `mk_${tenantId.replace(/-/g, '')}_${randomBytes(24).toString('base64url')}`
  const prefix = `${key.slice(0, 7)}…${key.slice(-4)}`
  const { data, error } = await t(db).from('api_keys').insert({ tenant_id: tenantId, name, prefix, key_hash: hashKey(key), scopes, created_by: input.createdBy })
    .select('id, name, prefix, scopes, created_by, created_at, last_used_at, revoked_at').single()
  if (error) throw new Error('No se pudo crear la llave')
  return { key, record: data as ApiKeyRow }
}

export async function revokeApiKey(db: Db, tenantId: string, id: number): Promise<void> {
  await t(db).from('api_keys').update({ revoked_at: new Date().toISOString() }).eq('tenant_id', tenantId).eq('id', id).is('revoked_at', null)
}

/** Verifica la llave (hash + no revocada) con el cliente de SU tienda. */
export async function verifyApiKey(db: Db, tenantId: string, key: string): Promise<{ id: number; scopes: ApiScope[] } | null> {
  const { data } = await t(db).from('api_keys').select('id, scopes, revoked_at').eq('tenant_id', tenantId).eq('key_hash', hashKey(key)).maybeSingle()
  if (!data || data.revoked_at) return null
  void t(db).from('api_keys').update({ last_used_at: new Date().toISOString() }).eq('id', data.id).then(() => undefined, () => undefined)
  return { id: data.id, scopes: data.scopes as ApiScope[] }
}

// ── API pública: lectura ─────────────────────────────────────────────────────

const ORDER_COLS = 'id, order_number, status, payment_status, payment_method, currency, subtotal, shipping_cost, discount, total, items, customer_name, customer_email, customer_phone, shipping_addr, tracking_number, carrier_name, created_at, updated_at'

export function toApiOrder(o: Record<string, unknown>) {
  const { customer_name, customer_email, customer_phone, shipping_addr, ...rest } = o
  return { ...rest, customer: { name: customer_name, email: customer_email, phone: customer_phone }, shipping_address: shipping_addr }
}

/** Pedidos paginados por cursor (`created_at` descendente; cursor = id). */
export async function apiListOrders(db: Db, tenantId: string, opts: { limit?: number; before?: number | null; since?: string | null; status?: string | null }) {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 100)
  let q = t(db).from('orders').select(ORDER_COLS).eq('tenant_id', tenantId).order('id', { ascending: false }).limit(limit + 1)
  if (opts.before) q = q.lt('id', opts.before)
  if (opts.since) q = q.gte('updated_at', opts.since)
  if (opts.status) q = q.eq('status', opts.status)
  const { data, error } = await q
  if (error) throw new Error('consulta fallida')
  const rows = (data ?? []) as Array<Record<string, unknown>>
  const page = rows.slice(0, limit)
  return { data: page.map(toApiOrder), next_cursor: rows.length > limit ? (page[page.length - 1].id as number) : null }
}

export async function apiGetOrder(db: Db, tenantId: string, orderNumber: string) {
  const { data } = await t(db).from('orders').select(ORDER_COLS).eq('tenant_id', tenantId).eq('order_number', orderNumber).maybeSingle()
  return data ? toApiOrder(data) : null
}

const PRODUCT_COLS = 'id, name, slug, description, active, category_id, min_price, max_price, images, updated_at, variants:product_variants(id, sku, price, compare_at_price, stock, active, attributes)'

export async function apiListProducts(db: Db, tenantId: string, opts: { limit?: number; before?: number | null; since?: string | null }) {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 100)
  let q = t(db).from('products').select(PRODUCT_COLS).eq('tenant_id', tenantId).order('id', { ascending: false }).limit(limit + 1)
  if (opts.before) q = q.lt('id', opts.before)
  if (opts.since) q = q.gte('updated_at', opts.since)
  const { data, error } = await q
  if (error) throw new Error('consulta fallida')
  const rows = (data ?? []) as Array<Record<string, unknown>>
  const page = rows.slice(0, limit)
  return { data: page, next_cursor: rows.length > limit ? (page[page.length - 1].id as number) : null }
}

export async function apiGetProduct(db: Db, tenantId: string, id: number) {
  const { data } = await t(db).from('products').select(PRODUCT_COLS).eq('tenant_id', tenantId).eq('id', id).maybeSingle()
  return data ?? null
}

/** Tiendas con entregas pendientes en la base compartida (para el barrido). */
export async function listTenantsWithDueWebhooks(db: Db): Promise<string[]> {
  const { data } = await t(db).from('webhook_deliveries').select('tenant_id').in('status', ['pending', 'failed']).lte('next_attempt_at', new Date().toISOString()).limit(2000)
  return [...new Set(((data ?? []) as Array<{ tenant_id: string }>).map((r) => r.tenant_id))]
}
