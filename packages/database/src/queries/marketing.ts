/**
 * E22 · HU-330/331/332 · Marketing: píxeles, atribución de campañas y
 * email-marketing swappable.
 *
 * - Tracking: IDs validados por formato (GA4, Meta Pixel, Clarity, LinkedIn).
 *   La tienda los carga SOLO con consentimiento (HU-152).
 * - Atribución (primer toque): cookie `mk_utm` con la campaña que trajo al
 *   visitante; se copia al pedido, al lead y a la solicitud. Reporte por campaña.
 * - MarketingProvider: interfaz swappable (Brevo hoy). Solo se envían contactos
 *   que dieron su autorización de marketing explícita.
 */
import type { Db } from '../client'
import { getActiveInstance } from './integration-instances'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>

// ── Tracking (HU-330) ─────────────────────────────────────────────────────────

export interface TrackingConfig {
  ga4_id?: string
  meta_pixel_id?: string
  clarity_id?: string
  linkedin_partner_id?: string
}

const TRACKING_RULES: Record<keyof TrackingConfig, { re: RegExp; label: string }> = {
  ga4_id: { re: /^G-[A-Z0-9]{4,15}$/, label: 'Google Analytics 4 (G-XXXXXXX)' },
  meta_pixel_id: { re: /^\d{10,20}$/, label: 'Meta Pixel (solo números)' },
  clarity_id: { re: /^[a-z0-9]{6,15}$/, label: 'Microsoft Clarity' },
  linkedin_partner_id: { re: /^\d{4,12}$/, label: 'LinkedIn Insight (Partner ID)' },
}

/** Valida y normaliza los IDs; vacíos se omiten. PURO. */
export function sanitizeTracking(input: Record<string, unknown>): { ok: true; value: TrackingConfig } | { ok: false; error: string } {
  const value: TrackingConfig = {}
  for (const [k, rule] of Object.entries(TRACKING_RULES) as Array<[keyof TrackingConfig, { re: RegExp; label: string }]>) {
    const raw = typeof input[k] === 'string' ? (input[k] as string).trim() : ''
    if (!raw) continue
    const v = k === 'ga4_id' ? raw.toUpperCase() : k === 'clarity_id' ? raw.toLowerCase() : raw
    if (!rule.re.test(v)) return { ok: false, error: `Formato inválido: ${rule.label}` }
    value[k] = v
  }
  return { ok: true, value }
}

/** IDs de tracking de la tienda ({} sin la migración o sin configurar). */
export async function getTracking(db: Db, tenantId: string): Promise<TrackingConfig> {
  const { data, error } = await t(db).from('store_config').select('*').eq('tenant_id', tenantId).maybeSingle()
  if (error || !data) return {}
  const raw = (data as Row).tracking
  if (!raw || typeof raw !== 'object') return {}
  const s = sanitizeTracking(raw as Record<string, unknown>)
  return s.ok ? s.value : {}
}

export async function saveTracking(db: Db, tenantId: string, input: Record<string, unknown>): Promise<{ ok: true; value: TrackingConfig } | { ok: false; error: string }> {
  const s = sanitizeTracking(input)
  if (!s.ok) return s
  const { error } = await t(db).from('store_config').update({ tracking: s.value, updated_at: new Date().toISOString() }).eq('tenant_id', tenantId)
  if (error) return { ok: false, error: 'No se pudo guardar (¿falta la migración 93?)' }
  return s
}

// ── Atribución (HU-331) ───────────────────────────────────────────────────────

export { UTM_COOKIE, UTM_KEYS, utmFromSearch, parseUtmCookie, resolveAttribution } from '../attribution'
export type { Utm } from '../attribution'

export interface CampaignRow { source: string; medium: string; campaign: string; orders: number; revenue: number; leads: number; requests: number }

/** Agrupa conversiones por fuente/medio/campaña. PURO. */
export function aggregateCampaigns(input: {
  orders: Array<{ utm: Record<string, string> | null; total: number; currency?: string | null }>
  leads: Array<{ utm: Record<string, string> | null }>
  requests: Array<{ utm: Record<string, string> | null }>
}, baseCurrency = 'COP'): CampaignRow[] {
  const map = new Map<string, CampaignRow>()
  const keyOf = (u: Record<string, string> | null) => {
    const source = u?.utm_source || '(directo)', medium = u?.utm_medium || '—', campaign = u?.utm_campaign || '—'
    const k = `${source}|${medium}|${campaign}`
    if (!map.has(k)) map.set(k, { source, medium, campaign, orders: 0, revenue: 0, leads: 0, requests: 0 })
    return map.get(k)!
  }
  // HU-467 · los ingresos se suman solo en la moneda base (no se mezclan monedas).
  for (const o of input.orders) {
    const r = keyOf(o.utm); r.orders++
    if (String(o.currency || baseCurrency).toUpperCase() === baseCurrency.toUpperCase()) r.revenue += Number(o.total) || 0
  }
  for (const l of input.leads) keyOf(l.utm).leads++
  for (const q of input.requests) keyOf(q.utm).requests++
  return [...map.values()].sort((a, b) => b.revenue - a.revenue || (b.leads + b.requests) - (a.leads + a.requests))
}

/** Reporte de campañas de los últimos `days` días (pedidos pagados + leads + solicitudes). */
export async function getCampaignReport(db: Db, days = 30, now = new Date(), baseCurrency = 'COP'): Promise<{ rows: CampaignRow[]; supported: boolean }> {
  const since = new Date(now.getTime() - days * 86_400_000).toISOString()
  const [o, l, r] = await Promise.all([
    t(db).from('orders').select('utm, total, currency, payment_status').gte('created_at', since).eq('payment_status', 'approved').limit(10000),
    t(db).from('form_submissions').select('utm').gte('created_at', since).limit(10000),
    t(db).from('requests').select('utm').gte('created_at', since).limit(10000),
  ])
  if (o.error) return { rows: [], supported: false }
  return {
    supported: true,
    rows: aggregateCampaigns({ orders: (o.data ?? []) as Row[] as never, leads: (l.data ?? []) as never, requests: (r.data ?? []) as never }, baseCurrency),
  }
}

/** CSV del reporte de campañas. PURO. */
export function campaignsToCsv(rows: CampaignRow[]): string {
  // Las UTM vienen de la URL (controladas por terceros): se neutralizan fórmulas de Excel.
  const esc = (v: string | number) => {
    const x = typeof v === 'number' ? String(v) : (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v)
    return /[",\n;]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x
  }
  const head = ['Fuente', 'Medio', 'Campaña', 'Pedidos pagados', 'Ingresos', 'Leads', 'Solicitudes']
  return [head, ...rows.map((r) => [r.source, r.medium, r.campaign, r.orders, Math.round(r.revenue * 100) / 100, r.leads, r.requests])]
    .map((l) => l.map(esc).join(',')).join('\n') + '\n'
}

/** Copia la atribución a un pedido ya creado (best-effort; sin la migración no hace nada). */
export async function setOrderAttribution(db: Db, orderNumber: string, utm: Record<string, string>): Promise<void> {
  if (!Object.keys(utm).length) return
  await t(db).from('orders').update({ utm }).eq('order_number', orderNumber)
}

// ── Email-marketing (HU-332) ──────────────────────────────────────────────────

export type MarketingEvent = 'lead' | 'request' | 'customer'

export interface MarketingContact { email: string; name?: string | null; attributes?: Record<string, string | number | boolean> }

export interface MarketingProvider {
  readonly name: string
  /** Crea o actualiza el contacto y lo agrega a las listas dadas. */
  upsertContact(contact: MarketingContact, listIds: number[]): Promise<void>
}

type Fetch = typeof fetch

export class BrevoProvider implements MarketingProvider {
  readonly name = 'brevo'
  constructor(private readonly apiKey: string, private readonly doFetch: Fetch = fetch) {}

  async upsertContact(contact: MarketingContact, listIds: number[]): Promise<void> {
    const [first, ...rest] = (contact.name ?? '').trim().split(/\s+/)
    const res = await this.doFetch('https://api.brevo.com/v3/contacts', {
      method: 'POST',
      headers: { 'api-key': this.apiKey, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        email: contact.email, updateEnabled: true, listIds: listIds.length ? listIds : undefined,
        attributes: { ...(first ? { FIRSTNAME: first } : {}), ...(rest.length ? { LASTNAME: rest.join(' ') } : {}), ...(contact.attributes ?? {}) },
      }),
      signal: AbortSignal.timeout(5000),
    })
    if (!res.ok && res.status !== 204) throw new Error(`brevo ${res.status}`)
  }
}

/** Proveedor activo del tenant + listas configuradas por evento. */
export function marketingProviderFrom(provider: string, creds: Record<string, string | undefined>, doFetch?: Fetch): { provider: MarketingProvider; lists: Record<MarketingEvent, number[]> } | null {
  const ids = (v: string | undefined) => (v ?? '').split(/[,\s]+/).map(Number).filter((n) => Number.isInteger(n) && n > 0)
  const lists = { lead: ids(creds.list_leads), request: ids(creds.list_requests), customer: ids(creds.list_customers) }
  if (provider === 'brevo' && creds.api_key) return { provider: new BrevoProvider(creds.api_key, doFetch), lists }
  return null
}

/**
 * Envía el contacto al email-marketing de la tienda (si hay uno activo).
 * Llamar SOLO con autorización de marketing del titular. Best-effort: nunca lanza.
 */
export async function syncMarketingContact(db: Db, tenantId: string, event: MarketingEvent, contact: MarketingContact): Promise<boolean> {
  try {
    const inst = await getActiveInstance(db, tenantId, 'marketing')
    if (!inst?.enabled) return false
    const m = marketingProviderFrom(inst.provider, inst.credentials as Record<string, string | undefined>)
    if (!m) return false
    await m.provider.upsertContact({ ...contact, attributes: { ...(contact.attributes ?? {}), MERKIAI_EVENT: event } }, m.lists[event])
    return true
  } catch {
    return false
  }
}

/** ¿La tienda tiene un email-marketing activo? (para ofrecer la casilla de novedades). */
export async function hasActiveMarketing(db: Db, tenantId: string): Promise<boolean> {
  try {
    const inst = await getActiveInstance(db, tenantId, 'marketing')
    return !!inst?.enabled
  } catch { return false }
}
