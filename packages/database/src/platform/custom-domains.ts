/**
 * Multi-dominio por tenant (HU-279). Capa de datos sobre `tenant_custom_domains`
 * en la BD de plataforma. Reutiliza el núcleo puro `domain-verification`.
 *
 * Nadie la consume aún: la resolución de host, el admin y el aprovisionamiento
 * siguen usando las columnas de `tenants` hasta el cutover. No-breaking.
 */
import {
  normalizeDomain, isValidDomain, makeVerifyToken,
  expectedTxtName, expectedTxtValue, verifyTxt,
} from './domain-verification'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any
export type TxtResolver = (name: string) => Promise<Array<string | string[]>>

export type CustomDomainStatus = 'pending' | 'verified' | 'active'

export interface CustomDomain {
  id: string
  tenantId: string
  domain: string
  status: CustomDomainStatus
  isPrimary: boolean
  verifyToken: string | null
  createdAt: string
}

interface Row {
  id: string; tenant_id: string; domain: string; status: CustomDomainStatus
  is_primary: boolean; verify_token: string | null; created_at: string
}
const toModel = (r: Row): CustomDomain => ({
  id: r.id, tenantId: r.tenant_id, domain: r.domain, status: r.status,
  isPrimary: r.is_primary, verifyToken: r.verify_token, createdAt: r.created_at,
})

/** Lista los dominios de un tenant (el primario primero, luego por antigüedad). */
export async function listDomains(db: Db, tenantId: string): Promise<CustomDomain[]> {
  const { data, error } = await db
    .from('tenant_custom_domains')
    .select('*')
    .eq('tenant_id', tenantId)
    .order('is_primary', { ascending: false })
    .order('created_at', { ascending: true })
  if (error) throw error
  return (data ?? []).map((r: Row) => toModel(r))
}

export interface AddDomainResult {
  ok: boolean; error?: string; id?: string; domain?: string; txtName?: string; txtValue?: string
}

/** Agrega un dominio nuevo (pending + token TXT). No lo activa. */
export async function addDomain(db: Db, tenantId: string, input: string, rng: () => number = Math.random): Promise<AddDomainResult> {
  const domain = normalizeDomain(input)
  if (!isValidDomain(domain)) return { ok: false, error: 'Dominio inválido o no permitido.' }
  const token = makeVerifyToken(rng)
  const { data, error } = await db
    .from('tenant_custom_domains')
    .insert({ tenant_id: tenantId, domain, status: 'pending', verify_token: token, is_primary: false })
    .select('id')
    .single()
  if (error) {
    if ((error as { code?: string }).code === '23505') return { ok: false, error: 'Ese dominio ya está registrado.' }
    return { ok: false, error: error.message }
  }
  return { ok: true, id: data.id, domain, txtName: expectedTxtName(domain), txtValue: expectedTxtValue(token) }
}

/** Verifica la propiedad (TXT) de un dominio → lo deja en `verified`. */
export async function verifyDomain(db: Db, domainId: string, resolveTxt: TxtResolver): Promise<{ ok: boolean; error?: string }> {
  const { data: d } = await db
    .from('tenant_custom_domains')
    .select('domain, verify_token, status')
    .eq('id', domainId)
    .maybeSingle()
  if (!d?.domain || !d?.verify_token) return { ok: false, error: 'Dominio no encontrado o sin token.' }

  let records: Array<string | string[]>
  try { records = await resolveTxt(expectedTxtName(d.domain)) }
  catch { return { ok: false, error: 'No se pudo resolver el TXT (aún propagando).' } }
  if (!verifyTxt(records, d.verify_token)) return { ok: false, error: 'El TXT no coincide todavía.' }

  const { error } = await db.from('tenant_custom_domains').update({ status: 'verified' }).eq('id', domainId)
  if (error) return { ok: false, error: error.message }
  return { ok: true }
}

/**
 * Marca un dominio verificado como PRIMARIO (canónico) y activo; desmarca el
 * primario anterior (sigue activo como alias). Solo se permite sobre verified/active.
 */
export async function setPrimaryDomain(db: Db, tenantId: string, domainId: string): Promise<{ ok: boolean; error?: string }> {
  const { data: d } = await db
    .from('tenant_custom_domains')
    .select('status').eq('id', domainId).eq('tenant_id', tenantId).maybeSingle()
  if (!d) return { ok: false, error: 'Dominio no encontrado.' }
  if (d.status === 'pending') return { ok: false, error: 'Verifica el dominio antes de hacerlo principal.' }

  const off = await db.from('tenant_custom_domains').update({ is_primary: false }).eq('tenant_id', tenantId).eq('is_primary', true)
  if (off.error) return { ok: false, error: off.error.message }
  const on = await db.from('tenant_custom_domains').update({ is_primary: true, status: 'active' }).eq('id', domainId)
  if (on.error) return { ok: false, error: on.error.message }
  return { ok: true }
}

/** Activa un dominio verificado (resuelve al tenant) SIN marcarlo primario (alias). */
export async function activateDomain(db: Db, tenantId: string, domainId: string): Promise<{ ok: boolean; error?: string }> {
  const { data: d } = await db
    .from('tenant_custom_domains')
    .select('status').eq('id', domainId).eq('tenant_id', tenantId).maybeSingle()
  if (!d) return { ok: false, error: 'Dominio no encontrado.' }
  if (d.status === 'pending') return { ok: false, error: 'Verifica el dominio antes de activarlo.' }
  const { error } = await db.from('tenant_custom_domains').update({ status: 'active' }).eq('id', domainId).eq('tenant_id', tenantId)
  if (error) return { ok: false, error: error.message }
  return { ok: true }
}

/** Dominio por id (para operaciones de hosting / sync). */
export async function getDomainById(db: Db, tenantId: string, domainId: string): Promise<CustomDomain | null> {
  const { data } = await db
    .from('tenant_custom_domains').select('*').eq('id', domainId).eq('tenant_id', tenantId).maybeSingle()
  return data ? toModel(data as Row) : null
}

/** Quita un dominio. */
export async function removeDomain(db: Db, tenantId: string, domainId: string): Promise<{ ok: boolean; error?: string }> {
  const { error } = await db.from('tenant_custom_domains').delete().eq('tenant_id', tenantId).eq('id', domainId)
  if (error) return { ok: false, error: error.message }
  return { ok: true }
}

// ── HU-516 · dominios por proveedor (piloto Cloudflare) e indicador de activación ──

export type HostingProviderId = 'cloudflare' | 'vercel'

export interface HostingDomainRow {
  id: string; tenantId: string; tenantName: string | null; domain: string; status: CustomDomainStatus; isPrimary: boolean
  tenantProvider: HostingProviderId | null; hostingProvider: HostingProviderId | null; linkedAt: string | null; activeAt: string | null
}

/** Segundos entre el alta en el proveedor y el primer «activo» (null si aún no). PURA. */
export function activationSeconds(d: Pick<HostingDomainRow, 'linkedAt' | 'activeAt'>): number | null {
  if (!d.linkedAt || !d.activeAt) return null
  const s = (Date.parse(d.activeAt) - Date.parse(d.linkedAt)) / 1000
  return Number.isFinite(s) && s >= 0 ? Math.round(s) : null
}

/** Mediana y p90 de los tiempos de activación (segundos). PURA. */
export function activationStats(rows: Array<Pick<HostingDomainRow, 'linkedAt' | 'activeAt'>>): { count: number; medianSec: number | null; p90Sec: number | null } {
  const v = rows.map(activationSeconds).filter((x): x is number => x != null).sort((a, b) => a - b)
  const q = (p: number) => (v.length ? v[Math.min(v.length - 1, Math.ceil(p * v.length) - 1)] : null)
  return { count: v.length, medianSec: q(0.5), p90Sec: q(0.9) }
}

/** Todos los dominios propios con su comercio y proveedor (panel de la consola). */
export async function listHostingDomains(db: Db): Promise<HostingDomainRow[]> {
  const { data, error } = await db.from('tenant_custom_domains')
    .select('id, tenant_id, domain, status, is_primary, hosting_provider, hosting_linked_at, hosting_active_at, tenant:tenants(name, hosting_provider)')
    .order('created_at', { ascending: true }).limit(500)
  if (error) throw error
  return ((data ?? []) as Array<Row & { hosting_provider: HostingProviderId | null; hosting_linked_at: string | null; hosting_active_at: string | null; tenant: { name: string | null; hosting_provider: HostingProviderId | null } | null }>).map((r) => ({
    id: r.id, tenantId: r.tenant_id, tenantName: r.tenant?.name ?? null, domain: r.domain, status: r.status, isPrimary: r.is_primary,
    tenantProvider: r.tenant?.hosting_provider ?? null, hostingProvider: r.hosting_provider, linkedAt: r.hosting_linked_at, activeAt: r.hosting_active_at,
  }))
}

/** Proveedor de dominios fijado para un comercio (null = el global). Tolerante si falta la migración 17. */
export async function getTenantHostingProvider(db: Db, tenantId: string): Promise<HostingProviderId | null> {
  const { data, error } = await db.from('tenants').select('hosting_provider').eq('id', tenantId).maybeSingle()
  if (error) return null
  const p = (data as { hosting_provider?: string | null } | null)?.hosting_provider
  return p === 'cloudflare' || p === 'vercel' ? p : null
}

export async function setTenantHostingProvider(db: Db, tenantId: string, provider: HostingProviderId | null): Promise<void> {
  const { error } = await db.from('tenants').update({ hosting_provider: provider }).eq('id', tenantId)
  if (error) throw error
}

/** Registra el alta en el proveedor (reinicia el reloj de activación) o el primer «activo». */
export async function markDomainHosting(db: Db, domainId: string, ev: { provider: HostingProviderId; linked?: boolean; active?: boolean }, now = new Date()): Promise<void> {
  const patch: Record<string, unknown> = { hosting_provider: ev.provider }
  if (ev.linked) { patch.hosting_linked_at = now.toISOString(); patch.hosting_active_at = null }
  let q = db.from('tenant_custom_domains').update(patch).eq('id', domainId)
  if (ev.active) { q = db.from('tenant_custom_domains').update({ hosting_provider: ev.provider, hosting_active_at: now.toISOString() }).eq('id', domainId).is('hosting_active_at', null) }
  const { error } = await q
  if (error) throw error
}
