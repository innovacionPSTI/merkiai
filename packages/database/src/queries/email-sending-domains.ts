/**
 * HU-175 · Dominio de envío de correo por tienda: persistencia + orquestación con
 * el proveedor de la plataforma (ver `providers/email/domains.ts`).
 *
 * Máquina de estados (AC-2): pending → verifying → verified | failed.
 * `failed` puede volver a `verifying` al reintentar la verificación.
 */
import type { Db } from '../client'
import type { Database, Json } from '../types'
import {
  EmailDomainError, normalizeSendingDomain,
  type DnsRecordToCreate, type EmailDomainProvider, type SendingDomainStatus,
} from '../providers/email/domains'

type Row = Database['public']['Tables']['email_sending_domains']['Row']
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any

export interface SendingDomain {
  domain: string
  fromLocal: string
  fromEmail: string
  status: SendingDomainStatus
  records: DnsRecordToCreate[]
  lastError: string | null
  verifiedAt: string | null
  lastCheckedAt: string | null
  providerDomainId: string | null
}

function toDomain(r: Row): SendingDomain {
  return {
    domain: r.domain,
    fromLocal: r.from_local,
    fromEmail: `${r.from_local}@${r.domain}`,
    status: r.status,
    records: (Array.isArray(r.records) ? r.records : []) as unknown as DnsRecordToCreate[],
    lastError: r.last_error,
    verifiedAt: r.verified_at,
    lastCheckedAt: r.last_checked_at,
    providerDomainId: r.provider_domain_id,
  }
}

/** Dominio de envío de la tienda (o null). Falla en silencio si la migración no corrió. */
export async function getSendingDomain(db: Db, tenantId: string): Promise<SendingDomain | null> {
  const { data, error } = await t(db).from('email_sending_domains').select('*').eq('tenant_id', tenantId).maybeSingle()
  if (error || !data) return null
  return toDomain(data as Row)
}

export type RegisterResult =
  | { ok: true; domain: SendingDomain }
  | { ok: false; error: 'invalid_domain' | 'public_mailbox' | 'platform_domain' | 'invalid_local' | 'already_configured' | 'duplicate' | 'provider_unavailable' }

/**
 * AC-1 · Alta: valida, crea el dominio en el proveedor y guarda los registros DNS.
 * Un dominio por tienda (AC-5): si ya tiene uno, hay que quitarlo antes.
 */
export async function registerSendingDomain(
  db: Db, tenantId: string, provider: EmailDomainProvider,
  input: { domain: string; fromLocal?: string }, opts: { platformDomains?: string[] } = {},
): Promise<RegisterResult> {
  const v = normalizeSendingDomain(input.domain, input.fromLocal, opts.platformDomains)
  if ('error' in v) return { ok: false, error: v.error }
  if (await getSendingDomain(db, tenantId)) return { ok: false, error: 'already_configured' }

  // Unicidad dentro de la celda antes de tocar el proveedor (la RLS solo deja ver
  // la fila propia; el índice único global es la garantía final).
  let created
  try {
    created = await provider.create(v.domain)
  } catch (e) {
    if (e instanceof EmailDomainError && e.code === 'duplicate') return { ok: false, error: 'duplicate' }
    if (e instanceof EmailDomainError && e.code === 'invalid') return { ok: false, error: 'invalid_domain' }
    return { ok: false, error: 'provider_unavailable' }
  }
  const now = new Date().toISOString()
  const row = {
    tenant_id: tenantId, domain: v.domain, from_local: v.fromLocal, provider: provider.name,
    provider_domain_id: created.id, status: created.status, records: created.records as unknown as Json,
    last_error: null, verified_at: created.status === 'verified' ? now : null, last_checked_at: now, updated_at: now,
  }
  const { data, error } = await t(db).from('email_sending_domains').insert(row).select().single()
  if (error) {
    // Choque con otra tienda (índice único) → liberar el alta en el proveedor.
    await provider.remove(created.id).catch(() => undefined)
    return { ok: false, error: /duplicate|unique/i.test(error.message ?? '') ? 'duplicate' : 'provider_unavailable' }
  }
  return { ok: true, domain: toDomain(data as Row) }
}

/**
 * AC-3 · Verificación: pide al proveedor que revise el DNS (si `verify`) y
 * actualiza estado y registros. Sin `force`, no consulta más de una vez por minuto.
 */
export async function refreshSendingDomain(
  db: Db, tenantId: string, provider: EmailDomainProvider, opts: { verify?: boolean; force?: boolean; now?: Date } = {},
): Promise<SendingDomain | null> {
  const cur = await getSendingDomain(db, tenantId)
  if (!cur || !cur.providerDomainId) return cur
  const now = opts.now ?? new Date()
  const last = cur.lastCheckedAt ? Date.parse(cur.lastCheckedAt) : 0
  if (!opts.force && !opts.verify && now.getTime() - last < 60_000) return cur
  if (!opts.verify && cur.status === 'verified' && !opts.force) return cur

  let status: SendingDomainStatus = cur.status
  let records = cur.records
  let lastError: string | null = null
  try {
    if (opts.verify) await provider.verify(cur.providerDomainId)
    const d = await provider.get(cur.providerDomainId)
    status = opts.verify && d.status === 'failed' ? 'verifying' : d.status
    records = d.records
  } catch (e) {
    lastError = e instanceof EmailDomainError && e.code === 'not_found'
      ? 'El dominio ya no existe en el proveedor. Quítalo y agrégalo de nuevo.'
      : 'No se pudo consultar el proveedor. Intenta en unos minutos.'
    if (e instanceof EmailDomainError && e.code === 'not_found') status = 'failed'
  }
  const iso = now.toISOString()
  const patch = {
    status, records: records as unknown as Json, last_error: lastError, last_checked_at: iso, updated_at: iso,
    ...(status === 'verified' && cur.status !== 'verified' ? { verified_at: iso } : {}),
  }
  const { data } = await t(db).from('email_sending_domains').update(patch).eq('tenant_id', tenantId).select().maybeSingle()
  return data ? toDomain(data as Row) : { ...cur, status, records, lastError, lastCheckedAt: iso }
}

/** Quita el dominio (proveedor + fila). Los correos vuelven al remitente de la plataforma. */
export async function removeSendingDomain(db: Db, tenantId: string, provider: EmailDomainProvider): Promise<void> {
  const cur = await getSendingDomain(db, tenantId)
  if (!cur) return
  if (cur.providerDomainId) {
    await provider.remove(cur.providerDomainId).catch((e) => {
      if (!(e instanceof EmailDomainError && e.code === 'not_found')) throw e
    })
  }
  await t(db).from('email_sending_domains').delete().eq('tenant_id', tenantId)
}

/** Cambia la parte local del remitente (pedidos@ → hola@) sin re-verificar. */
export async function updateSendingFromLocal(db: Db, tenantId: string, rawLocal: string): Promise<SendingDomain | null | 'invalid_local'> {
  const cur = await getSendingDomain(db, tenantId)
  if (!cur) return null
  const v = normalizeSendingDomain(cur.domain, rawLocal)
  if ('error' in v) return 'invalid_local'
  const { data } = await t(db).from('email_sending_domains').update({ from_local: v.fromLocal, updated_at: new Date().toISOString() }).eq('tenant_id', tenantId).select().maybeSingle()
  return data ? toDomain(data as Row) : cur
}
