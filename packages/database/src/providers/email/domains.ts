/**
 * HU-175 · Dominios de envío por tienda gestionados en la cuenta de correo de la
 * PLATAFORMA (Resend Domains API). La tienda no necesita cuenta propia: agrega
 * su dominio, crea los registros DNS que le mostramos y, cuando el proveedor lo
 * verifica, sus correos salen desde ese dominio.
 *
 * API (Resend, https://resend.com/docs/api-reference/domains):
 *   POST   /domains              { name }            → { id, name, status, records[] }
 *   GET    /domains/{id}                             → { id, name, status, records[] }
 *   POST   /domains/{id}/verify                      → { object, id }
 *   DELETE /domains/{id}
 * `status`: not_started | pending | verified | failed | temporary_failure.
 * `records[]`: { record: 'SPF'|'DKIM'|…, name, type, value, ttl?, priority?, status }.
 *
 * Hacia afuera solo salen estados abstractos y registros DNS (sin la API key).
 */

export type SendingDomainStatus = 'pending' | 'verifying' | 'verified' | 'failed'

export interface DnsRecordToCreate {
  /** Propósito: SPF, DKIM, MX (return-path), DMARC. */
  purpose: string
  type: string
  name: string
  value: string
  priority?: number
  ttl?: string | number
  /** Estado del registro según el proveedor (si lo reporta). */
  status?: string
  /** `true` = recomendado, no lo exige el proveedor (DMARC). */
  recommended?: boolean
}

export interface ProviderDomain {
  id: string
  name: string
  status: SendingDomainStatus
  records: DnsRecordToCreate[]
}

export interface EmailDomainProvider {
  readonly name: string
  create(domain: string): Promise<ProviderDomain>
  get(id: string): Promise<ProviderDomain>
  verify(id: string): Promise<void>
  remove(id: string): Promise<void>
}

/** Error de proveedor con código abstracto (para mensajes en el panel). */
export class EmailDomainError extends Error {
  constructor(public readonly code: 'duplicate' | 'invalid' | 'not_found' | 'unavailable', message: string) {
    super(message)
  }
}

/** Mapea el estado del proveedor a la máquina de estados (AC-2). */
export function mapProviderStatus(raw: unknown): SendingDomainStatus {
  switch (raw) {
    case 'verified': return 'verified'
    case 'failed': return 'failed'
    case 'pending':
    case 'temporary_failure': return 'verifying'
    default: return 'pending' // not_started / desconocido
  }
}

/** DMARC recomendado (el proveedor no lo crea ni lo exige). */
export function dmarcRecord(domain: string): DnsRecordToCreate {
  return { purpose: 'DMARC', type: 'TXT', name: `_dmarc.${domain}`, value: 'v=DMARC1; p=none;', recommended: true }
}

type Fetch = typeof fetch
interface ResendRecord { record?: string; name?: string; type?: string; value?: string; ttl?: string | number; priority?: number; status?: string }
interface ResendDomain { id?: string; name?: string; status?: string; records?: ResendRecord[] }

function toDomain(d: ResendDomain): ProviderDomain {
  if (!d.id || !d.name) throw new EmailDomainError('unavailable', 'respuesta del proveedor incompleta')
  const records: DnsRecordToCreate[] = (d.records ?? []).map((r) => ({
    purpose: r.record ?? r.type ?? 'DNS',
    type: r.type ?? 'TXT',
    name: r.name ?? '',
    value: r.value ?? '',
    ...(r.priority !== undefined ? { priority: r.priority } : {}),
    ...(r.ttl !== undefined ? { ttl: r.ttl } : {}),
    ...(r.status ? { status: r.status } : {}),
  }))
  return { id: d.id, name: d.name, status: mapProviderStatus(d.status), records: [...records, dmarcRecord(d.name)] }
}

export class ResendDomainProvider implements EmailDomainProvider {
  readonly name = 'resend'
  private readonly base = 'https://api.resend.com/domains'

  constructor(private readonly apiKey: string, private readonly doFetch: Fetch = fetch) {
    if (!apiKey) throw new EmailDomainError('unavailable', 'sin API key de la plataforma')
  }

  private async call(path: string, init: RequestInit = {}): Promise<unknown> {
    const res = await this.doFetch(`${this.base}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
    })
    if (res.ok) return res.status === 204 ? null : res.json().catch(() => null)
    const text = await res.text().catch(() => '')
    if (res.status === 404) throw new EmailDomainError('not_found', 'dominio no encontrado en el proveedor')
    if (res.status === 409 || /already/i.test(text)) throw new EmailDomainError('duplicate', 'el dominio ya está registrado')
    if (res.status === 422 || res.status === 400) throw new EmailDomainError('invalid', `dominio rechazado: ${text.slice(0, 160)}`)
    throw new EmailDomainError('unavailable', `proveedor ${res.status}`)
  }

  async create(domain: string): Promise<ProviderDomain> {
    return toDomain((await this.call('', { method: 'POST', body: JSON.stringify({ name: domain }) })) as ResendDomain)
  }

  async get(id: string): Promise<ProviderDomain> {
    return toDomain((await this.call(`/${encodeURIComponent(id)}`)) as ResendDomain)
  }

  async verify(id: string): Promise<void> {
    await this.call(`/${encodeURIComponent(id)}/verify`, { method: 'POST' })
  }

  async remove(id: string): Promise<void> {
    await this.call(`/${encodeURIComponent(id)}`, { method: 'DELETE' })
  }
}

// ── Validación pura del dominio que ingresa la tienda ─────────────────────────

/** Dominios de buzones públicos: no se pueden verificar como propios. */
const PUBLIC_MAILBOX_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'hotmail.com', 'outlook.com', 'live.com', 'msn.com', 'yahoo.com', 'yahoo.es',
  'icloud.com', 'me.com', 'aol.com', 'proton.me', 'protonmail.com', 'gmx.com', 'zoho.com',
])

export type DomainInputResult =
  | { ok: true; domain: string; fromLocal: string }
  | { ok: false; error: 'invalid_domain' | 'public_mailbox' | 'platform_domain' | 'invalid_local' }

/**
 * Normaliza `dominio` (acepta URL o correo) y la parte local del remitente.
 * `platformDomains` = dominios propios de la plataforma, que una tienda no puede reclamar.
 */
export function normalizeSendingDomain(rawDomain: string, rawLocal = 'pedidos', platformDomains: string[] = []): DomainInputResult {
  let d = String(rawDomain ?? '').trim().toLowerCase()
  if (d.includes('@')) d = d.split('@').pop() ?? ''
  d = d.replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/\.$/, '')
  const label = '[a-z0-9]([a-z0-9-]*[a-z0-9])?'
  if (!new RegExp(`^${label}(\\.${label})+$`).test(d) || d.length > 253) return { ok: false, error: 'invalid_domain' }
  if (PUBLIC_MAILBOX_DOMAINS.has(d)) return { ok: false, error: 'public_mailbox' }
  for (const p of platformDomains.map((x) => x.trim().toLowerCase()).filter(Boolean)) {
    if (d === p || d.endsWith(`.${p}`)) return { ok: false, error: 'platform_domain' }
  }
  const local = String(rawLocal ?? '').trim().toLowerCase() || 'pedidos'
  if (!/^[a-z0-9][a-z0-9._+-]{0,63}$/.test(local)) return { ok: false, error: 'invalid_local' }
  return { ok: true, domain: d, fromLocal: local }
}
