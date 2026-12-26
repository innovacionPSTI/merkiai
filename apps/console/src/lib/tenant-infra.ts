/**
 * Capa de datos de la config de infra por-tenant (HU-361 · ADR-007), BD de
 * PLATAFORMA. Solo config NO secreta; los secretos se gestionan con el vault
 * (HU-362). Gestión simple desde la consola — sin JSON ni estructuras complejas.
 */
import { platformDb } from './platform-db'
import type { InfraConfigStatus } from '@merkiai/tenancy'
import { listInfraConfigRows, getInfraSecretRefRow, patchInfraConfig, upsertInfraConfig, deleteInfraConfig } from '@merkiai/database/platform/tenant-infra'
import { listTenantNames } from '@merkiai/database/platform/tenants'

export const INFRA_STATUSES: InfraConfigStatus[] = ['draft', 'active', 'rotating', 'disabled']

/** Etiqueta legible para cada estado (UI). */
export const INFRA_STATUS_LABEL: Record<InfraConfigStatus, string> = {
  draft: 'Borrador',
  active: 'Activa',
  rotating: 'Rotando',
  disabled: 'Deshabilitada',
}

/** Fila de `tenant_infra_config` + nombre del tenant (para la lista). */
export interface TenantInfraRow {
  tenant_id: string
  tenant_name: string | null
  db_ref: string
  db_url: string
  base_url: string | null
  sentry_dsn: string | null
  region: string | null
  status: InfraConfigStatus
  updated_at: string
  /** HU-200 AC-7 · costo mensual del destino (centavos) y su moneda. */
  monthly_cost_cents: number | null
  cost_currency: string
  // Indicadores (NO exponen el valor ni la referencia): solo si ya está cargado.
  has_anon_key: boolean
  has_service_key: boolean
  has_jwt_secret: boolean
}

/** Entrada ya validada, lista para persistir. */
export interface TenantInfraInput {
  tenant_id: string
  db_ref: string
  db_url: string
  base_url: string | null
  sentry_dsn: string | null
  region: string | null
  status: InfraConfigStatus
  /** Solo se envían si se diligencian (sin la migración 18 no se tocan). */
  monthly_cost_cents?: number | null
  cost_currency?: string
}

const DB_REF_RE = /^[a-z0-9][a-z0-9-]{1,39}$/

/**
 * Valida los campos del formulario (PURO). Mensajes claros para la UI; nada de
 * JSON. Normaliza vacíos a null.
 */
export function parseInfraForm(raw: {
  tenant_id: string
  db_ref: string
  db_url: string
  base_url: string
  sentry_dsn: string
  region: string
  status: string
  monthly_cost?: string
  cost_currency?: string
}): { ok: true; value: TenantInfraInput } | { ok: false; error: string } {
  const tenant_id = raw.tenant_id.trim()
  if (!tenant_id) return { ok: false, error: 'Selecciona el cliente (tenant).' }

  const db_ref = raw.db_ref.trim().toLowerCase()
  if (db_ref === 'shared') return { ok: false, error: 'La clave de routing no puede ser "shared" (eso es el clúster compartido).' }
  if (!DB_REF_RE.test(db_ref)) return { ok: false, error: 'Clave de routing inválida: 2–40 caracteres a–z, 0–9 o guion.' }

  const db_url = raw.db_url.trim()
  if (!/^https?:\/\/.+/.test(db_url)) return { ok: false, error: 'El endpoint de la base de datos debe ser una URL (https://…).' }

  const status = raw.status.trim() as InfraConfigStatus
  if (!INFRA_STATUSES.includes(status)) return { ok: false, error: 'Estado inválido.' }

  const opt = (v: string) => (v.trim() ? v.trim() : null)

  // HU-200 AC-7 · costo mensual opcional (acepta «45», «45.50» o «45,50»).
  const costRaw = (raw.monthly_cost ?? '').trim().replace(/\s/g, '').replace(',', '.')
  let cost: { monthly_cost_cents: number; cost_currency: string } | null = null
  if (costRaw) {
    if (!/^\d{1,9}(\.\d{1,2})?$/.test(costRaw)) return { ok: false, error: 'Costo mensual inválido: usa un número como 45 o 45.50.' }
    const currency = (raw.cost_currency ?? 'USD').trim().toUpperCase() || 'USD'
    if (!/^[A-Z]{3}$/.test(currency)) return { ok: false, error: 'Moneda inválida: usa el código de 3 letras (USD, COP…).' }
    cost = { monthly_cost_cents: Math.round(Number(costRaw) * 100), cost_currency: currency }
  }
  return {
    ok: true,
    value: {
      tenant_id,
      db_ref,
      db_url,
      base_url: opt(raw.base_url),
      sentry_dsn: opt(raw.sentry_dsn),
      region: opt(raw.region),
      status,
      ...(cost ?? {}),
    },
  }
}

export interface DestinationCost {
  tenantId: string; tenantName: string | null; dbRef: string; region: string | null; status: InfraConfigStatus
  planName: string | null; planCents: number | null; planCurrency: string | null
  costCents: number | null; costCurrency: string
  /** Precio del plan − costo, solo si están en la misma moneda. */
  marginCents: number | null
}

/**
 * HU-200 AC-7 · Resumen de costos por destino (PURO): cada BD dedicada con su
 * costo y el precio del plan de la tienda, y cuántas tiendas siguen en la compartida.
 */
export function costSummary(
  configs: Pick<TenantInfraRow, 'tenant_id' | 'tenant_name' | 'db_ref' | 'region' | 'status' | 'monthly_cost_cents' | 'cost_currency'>[],
  tenants: Array<{ id: string; plan: string | null; db_ref?: string | null }>,
  plans: Array<{ key: string; name: string; price_cents: number; currency: string }>,
): { shared: number; dedicated: DestinationCost[]; totalByCurrency: Record<string, number> } {
  const planOf = new Map(plans.map((p) => [p.key, p]))
  const tenantOf = new Map(tenants.map((t) => [t.id, t]))
  const dedicatedIds = new Set(configs.map((c) => c.tenant_id))
  const totalByCurrency: Record<string, number> = {}
  const dedicated = configs.map((c) => {
    const plan = planOf.get(tenantOf.get(c.tenant_id)?.plan ?? '') ?? null
    const cost = c.monthly_cost_cents ?? null
    if (cost != null) totalByCurrency[c.cost_currency] = (totalByCurrency[c.cost_currency] ?? 0) + cost
    return {
      tenantId: c.tenant_id, tenantName: c.tenant_name, dbRef: c.db_ref, region: c.region, status: c.status,
      planName: plan?.name ?? null, planCents: plan?.price_cents ?? null, planCurrency: plan?.currency ?? null,
      costCents: cost, costCurrency: c.cost_currency,
      marginCents: plan && cost != null && plan.currency === c.cost_currency ? plan.price_cents - cost : null,
    }
  })
  return { shared: tenants.filter((t) => !dedicatedIds.has(t.id)).length, dedicated, totalByCurrency }
}

interface InfraCfgRaw {
  tenant_id: string; db_ref: string; db_url: string; base_url: string | null
  sentry_dsn: string | null; region: string | null; status: InfraConfigStatus; updated_at: string
  secret_ref_anon_key: string | null; secret_ref_service_key: string | null; secret_ref_jwt_secret: string | null
  monthly_cost_cents?: number | null; cost_currency?: string | null
}

/** Lista las configs de infra con el nombre del tenant (join en memoria). */
export async function listTenantInfra(): Promise<TenantInfraRow[]> {
  const db = platformDb()
  const [cfgs, tenants] = await Promise.all([listInfraConfigRows(db), listTenantNames(db)])
  const nameById = new Map((tenants ?? []).map((t: { id: string; name: string | null }) => [t.id, t.name]))
  return ((cfgs ?? []) as InfraCfgRaw[]).map((c) => ({
    tenant_id: c.tenant_id, db_ref: c.db_ref, db_url: c.db_url, base_url: c.base_url,
    sentry_dsn: c.sentry_dsn, region: c.region, status: c.status, updated_at: c.updated_at,
    tenant_name: nameById.get(c.tenant_id) ?? null,
    monthly_cost_cents: c.monthly_cost_cents ?? null,
    cost_currency: c.cost_currency ?? 'USD',
    has_anon_key: !!c.secret_ref_anon_key,
    has_service_key: !!c.secret_ref_service_key,
    has_jwt_secret: !!c.secret_ref_jwt_secret,
  }))
}

/** Referencias de secreto actuales de un tenant (para rotar vs crear). */
export async function getInfraSecretRefs(tenantId: string): Promise<{
  anon: string | null; service: string | null; jwt: string | null
}> {
  const data = await getInfraSecretRefRow(platformDb(), tenantId)
  return {
    anon: data?.secret_ref_anon_key ?? null,
    service: data?.secret_ref_service_key ?? null,
    jwt: data?.secret_ref_jwt_secret ?? null,
  }
}

/** Fija las referencias de secreto (columnas secret_ref_*) de un tenant. */
export async function setInfraSecretRefs(
  tenantId: string,
  refs: { anon?: string; service?: string; jwt?: string },
): Promise<{ error?: string }> {
  const patch: Record<string, string> = {}
  if (refs.anon) patch.secret_ref_anon_key = refs.anon
  if (refs.service) patch.secret_ref_service_key = refs.service
  if (refs.jwt) patch.secret_ref_jwt_secret = refs.jwt
  if (Object.keys(patch).length === 0) return {}
  return patchInfraConfig(platformDb(), tenantId, patch)
}

/** Crea o actualiza la config de un tenant (upsert por `tenant_id`). */
export async function upsertTenantInfra(value: TenantInfraInput): Promise<{ error?: string }> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return upsertInfraConfig(platformDb(), value as any)
}

/** Elimina la config de infra de un tenant. */
export async function deleteTenantInfra(tenantId: string): Promise<void> {
  await deleteInfraConfig(platformDb(), tenantId)
}
