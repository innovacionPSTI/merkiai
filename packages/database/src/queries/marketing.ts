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
import { createHash } from 'node:crypto'
import type { Db } from '../client'
import { getActiveInstance } from './integration-instances'
import { updateStoreConfig, type UpdateStoreConfigInput } from './store-config'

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
  // HU-197 · la configuración de la tienda la escribe su dominio (plataforma).
  try { await updateStoreConfig({ tracking: s.value } as unknown as UpdateStoreConfigInput, db, tenantId) } catch { return { ok: false, error: 'No se pudo guardar (¿falta la migración 93?)' } }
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

// `setOrderAttribution` vive en el dominio de ventas (queries/orders, HU-197).

// ── Email-marketing (HU-332) ──────────────────────────────────────────────────

/** `newsletter` = suscripción al boletín del sitio; `customer` = otras altas con autorización (p. ej. membresías). */
export type MarketingEvent = 'lead' | 'request' | 'customer' | 'newsletter'

export interface MarketingContact { email: string; name?: string | null; attributes?: Record<string, string | number | boolean> }

export interface MarketingProvider {
  readonly name: string
  /** Crea o actualiza el contacto y lo agrega a las listas dadas. */
  upsertContact(contact: MarketingContact, listIds: number[]): Promise<void>
  /** HU-163 · baja de comunicaciones de marketing (idempotente; no existir no es error). */
  unsubscribe(email: string): Promise<void>
}

/** Etiqueta de origen de un contacto (`merkiai-boletin`, `merkiai-formulario`…). PURA. */
export function marketingOriginTag(event: MarketingEvent): string {
  return { newsletter: 'merkiai-boletin', lead: 'merkiai-formulario', request: 'merkiai-solicitud', customer: 'merkiai-cliente' }[event]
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

  async unsubscribe(email: string): Promise<void> {
    const res = await this.doFetch(`https://api.brevo.com/v3/contacts/${encodeURIComponent(email)}`, {
      method: 'PUT',
      headers: { 'api-key': this.apiKey, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ emailBlacklisted: true }),
      signal: AbortSignal.timeout(5000),
    })
    if (!res.ok && res.status !== 204 && res.status !== 404) throw new Error(`brevo ${res.status}`)
  }
}

/** HU-163 · Beehiiv (API v2): suscripciones de una publicación. */
export class BeehiivProvider implements MarketingProvider {
  readonly name = 'beehiiv'
  constructor(private readonly apiKey: string, private readonly publicationId: string, private readonly doubleOptIn: boolean, private readonly doFetch: Fetch = fetch) {}
  private url(path: string) { return `https://api.beehiiv.com/v2/publications/${encodeURIComponent(this.publicationId)}${path}` }
  private headers() { return { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json', accept: 'application/json' } }

  async upsertContact(contact: MarketingContact): Promise<void> {
    const res = await this.doFetch(this.url('/subscriptions'), {
      method: 'POST', headers: this.headers(),
      body: JSON.stringify({
        email: contact.email, reactivate_existing: true, send_welcome_email: true,
        double_opt_override: this.doubleOptIn ? 'on' : 'not_set',
        utm_source: 'merkiai', utm_medium: String(contact.attributes?.MERKIAI_ORIGIN ?? contact.attributes?.MERKIAI_EVENT ?? 'customer'),
      }),
      signal: AbortSignal.timeout(5000),
    })
    if (!res.ok) throw new Error(`beehiiv ${res.status}`)
  }

  async unsubscribe(email: string): Promise<void> {
    const found = await this.doFetch(this.url(`/subscriptions/by_email/${encodeURIComponent(email)}`), { headers: this.headers(), signal: AbortSignal.timeout(5000) })
    if (found.status === 404) return
    if (!found.ok) throw new Error(`beehiiv ${found.status}`)
    const id = ((await found.json().catch(() => ({}))) as { data?: { id?: string } }).data?.id
    if (!id) return
    const res = await this.doFetch(this.url(`/subscriptions/${encodeURIComponent(id)}`), {
      method: 'PUT', headers: this.headers(), body: JSON.stringify({ unsubscribe: true }), signal: AbortSignal.timeout(5000),
    })
    if (!res.ok && res.status !== 404) throw new Error(`beehiiv ${res.status}`)
  }
}

/** HU-163 · Mailchimp (Marketing API 3.0): miembros de una audiencia. */
export class MailchimpProvider implements MarketingProvider {
  readonly name = 'mailchimp'
  private readonly base: string
  constructor(private readonly apiKey: string, private readonly listId: string, private readonly doubleOptIn: boolean, private readonly doFetch: Fetch = fetch) {
    const dc = /-([a-z]{2,4}\d{1,3})$/.exec(apiKey)?.[1]
    if (!dc) throw new Error('La API key de Mailchimp debe terminar en el centro de datos (p. ej. …-us21).')
    this.base = `https://${dc}.api.mailchimp.com/3.0/lists/${encodeURIComponent(listId)}/members/`
  }
  private headers() { return { authorization: `Basic ${Buffer.from(`merkiai:${this.apiKey}`).toString('base64')}`, 'content-type': 'application/json', accept: 'application/json' } }
  private member(email: string) { return this.base + createHash('md5').update(email.trim().toLowerCase()).digest('hex') }

  async upsertContact(contact: MarketingContact): Promise<void> {
    const [first, ...rest] = (contact.name ?? '').trim().split(/\s+/)
    const res = await this.doFetch(this.member(contact.email), {
      method: 'PUT', headers: this.headers(),
      body: JSON.stringify({
        email_address: contact.email, status_if_new: this.doubleOptIn ? 'pending' : 'subscribed',
        merge_fields: { ...(first ? { FNAME: first } : {}), ...(rest.length ? { LNAME: rest.join(' ') } : {}) },
      }),
      signal: AbortSignal.timeout(5000),
    })
    if (!res.ok) throw new Error(`mailchimp ${res.status}`)
    // Etiqueta de origen (boletín, formulario, solicitud…) para segmentar en Mailchimp.
    const tag = contact.attributes?.MERKIAI_ORIGIN
    if (typeof tag === 'string' && tag) {
      const t = await this.doFetch(`${this.member(contact.email)}/tags`, {
        method: 'POST', headers: this.headers(), body: JSON.stringify({ tags: [{ name: tag, status: 'active' }] }), signal: AbortSignal.timeout(5000),
      })
      if (!t.ok && t.status !== 204) throw new Error(`mailchimp tags ${t.status}`)
    }
  }

  async unsubscribe(email: string): Promise<void> {
    const res = await this.doFetch(this.member(email), { method: 'PATCH', headers: this.headers(), body: JSON.stringify({ status: 'unsubscribed' }), signal: AbortSignal.timeout(5000) })
    if (!res.ok && res.status !== 404) throw new Error(`mailchimp ${res.status}`)
  }
}

/**
 * HU-163 · ¿Qué contactos se envían a la plataforma? Brevo los reparte por listas
 * (todos). Beehiiv y Mailchimp tienen una sola publicación/audiencia: por defecto
 * solo los suscriptores del boletín; «todos» agrega formularios, solicitudes y
 * membresías con autorización (marcados con su origen). PURA.
 */
export function marketingEventAllowed(provider: string, creds: Record<string, string | undefined>, event: MarketingEvent): boolean {
  if (provider === 'brevo') return true
  return event === 'newsletter' || /^todos$/i.test((creds.sync_scope ?? '').trim())
}

/** HU-163 · la tienda envía sus boletines desde la plataforma externa (no desde el panel). PURA. */
export function newsletterSentFromPlatform(creds: Record<string, string | undefined> | null | undefined): boolean {
  return /^(si|sí|true|1|on)$/i.test((creds?.newsletter_from_platform ?? '').trim())
}

/** Proveedor activo del tenant + listas configuradas por evento. */
export function marketingProviderFrom(provider: string, creds: Record<string, string | undefined>, doFetch?: Fetch): { provider: MarketingProvider; lists: Record<MarketingEvent, number[]> } | null {
  const ids = (v: string | undefined) => (v ?? '').split(/[,\s]+/).map(Number).filter((n) => Number.isInteger(n) && n > 0)
  const lists = { lead: ids(creds.list_leads), request: ids(creds.list_requests), customer: ids(creds.list_customers), newsletter: ids(creds.list_customers) }
  if (provider === 'brevo' && creds.api_key) return { provider: new BrevoProvider(creds.api_key, doFetch), lists }
  const doubleOptIn = /^(si|sí|true|1|on)$/i.test((creds.double_opt_in ?? '').trim())
  if (provider === 'beehiiv' && creds.api_key && creds.publication_id) return { provider: new BeehiivProvider(creds.api_key, creds.publication_id.trim(), doubleOptIn, doFetch), lists }
  if (provider === 'mailchimp' && creds.api_key && creds.list_id) {
    try { return { provider: new MailchimpProvider(creds.api_key.trim(), creds.list_id.trim(), doubleOptIn, doFetch), lists } } catch { return null }
  }
  return null
}

/** HU-163 · propaga una baja del sitio a la plataforma externa activa. Best-effort: nunca lanza. */
export async function unsubscribeMarketingContact(db: Db, tenantId: string, email: string): Promise<boolean> {
  try {
    const inst = await getActiveInstance(db, tenantId, 'marketing')
    if (!inst?.enabled) return false
    const m = marketingProviderFrom(inst.provider, inst.credentials as Record<string, string | undefined>)
    if (!m) return false
    await m.provider.unsubscribe(email.trim().toLowerCase())
    return true
  } catch {
    return false
  }
}

/** HU-163 · token del webhook entrante de bajas de la plataforma activa (null = no configurado). */
export async function getMarketingWebhookToken(db: Db, tenantId: string): Promise<string | null> {
  try {
    const inst = await getActiveInstance(db, tenantId, 'marketing')
    const tok = (inst?.credentials as Record<string, string | undefined> | undefined)?.webhook_token?.trim()
    return inst?.enabled && tok && tok.length >= 16 ? tok : null
  } catch { return null }
}

/**
 * Envía el contacto al email-marketing de la tienda (si hay uno activo).
 * Llamar SOLO con autorización de marketing del titular. Best-effort: nunca lanza.
 */
export async function syncMarketingContact(db: Db, tenantId: string, event: MarketingEvent, contact: MarketingContact): Promise<boolean> {
  try {
    const inst = await getActiveInstance(db, tenantId, 'marketing')
    if (!inst?.enabled) return false
    const creds = inst.credentials as Record<string, string | undefined>
    if (!marketingEventAllowed(inst.provider, creds, event)) return false
    const m = marketingProviderFrom(inst.provider, creds)
    if (!m) return false
    // Brevo conserva su atributo MERKIAI_EVENT histórico ('customer' para el boletín).
    const legacyEvent = event === 'newsletter' ? 'customer' : event
    await m.provider.upsertContact({ ...contact, attributes: { ...(contact.attributes ?? {}), MERKIAI_EVENT: legacyEvent, ...(inst.provider === 'brevo' ? {} : { MERKIAI_ORIGIN: marketingOriginTag(event) }) } }, m.lists[event])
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

/**
 * HU-163 · ¿La tienda envía los boletines desde su plataforma externa? Si es así,
 * el panel no envía (evita que los suscriptores reciban dos boletines).
 */
export async function getExternalNewsletterSender(db: Db, tenantId: string): Promise<string | null> {
  try {
    const inst = await getActiveInstance(db, tenantId, 'marketing')
    if (!inst?.enabled || !newsletterSentFromPlatform(inst.credentials as Record<string, string | undefined>)) return null
    return ({ beehiiv: 'Beehiiv', mailchimp: 'Mailchimp', brevo: 'Brevo' } as Record<string, string>)[inst.provider] ?? inst.provider
  } catch { return null }
}
