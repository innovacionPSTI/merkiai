/**
 * Validación pura de planes (HU-173). Sin dependencias de red/DB → testeable.
 */
export const PLAN_KEY_RE = /^[a-z0-9-]{2,30}$/
export const DATA_ISOLATION = ['shared', 'schema', 'dedicated'] as const
export type DataIsolation = (typeof DATA_ISOLATION)[number]

export interface PlanInput {
  key: string
  name: string
  price_cents: number
  currency: string
  features: Record<string, unknown>
  limits: Record<string, unknown>
  data_isolation: DataIsolation
  active: boolean
}

/** Parsea un objeto JSON plano; '' → {}. Devuelve null si es inválido o no-objeto. */
export function parseJsonObject(raw: string | undefined | null): Record<string, unknown> | null {
  if (!raw || !raw.trim()) return {}
  try {
    const v = JSON.parse(raw)
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/**
 * Construye `features`/`limits` desde campos por-clave del editor (HU-239 v2),
 * usando el catálogo canónico como fuente de las claves. Puro y testeable.
 *  - feature → boolean explícito (checkbox marcado o no).
 *  - limit   → número si se ingresó un valor válido ≥ 0; en blanco = ilimitado
 *              (se omite → `resolveLimit` cae al default del catálogo).
 */
export function buildEntitlements(
  raw: { features?: Record<string, boolean>; limits?: Record<string, string | undefined> },
  catalog: { key: string; kind: 'feature' | 'limit' }[],
): { features: Record<string, boolean>; limits: Record<string, number> } {
  const features: Record<string, boolean> = {}
  const limits: Record<string, number> = {}
  for (const def of catalog) {
    if (def.kind === 'feature') {
      features[def.key] = !!raw.features?.[def.key]
    } else {
      const v = (raw.limits?.[def.key] ?? '').toString().trim()
      if (v === '') continue // ilimitado
      const n = Number.parseInt(v, 10)
      if (Number.isFinite(n) && n >= 0) limits[def.key] = n
    }
  }
  return { features, limits }
}

export interface PlanFormFields {
  key?: string
  name?: string
  price_cents?: string
  currency?: string
  features?: string
  limits?: string
  data_isolation?: string
  active?: string
}

/** Valida y normaliza el formulario de plan. */
export function parsePlanForm(
  f: PlanFormFields,
): { ok: true; value: PlanInput } | { ok: false; error: string } {
  const key = (f.key ?? '').trim().toLowerCase()
  if (!PLAN_KEY_RE.test(key)) return { ok: false, error: 'key inválida (a-z, 0-9, -, 2-30)' }

  const name = (f.name ?? '').trim()
  if (!name) return { ok: false, error: 'nombre requerido' }

  const price_cents = Number.parseInt(f.price_cents ?? '0', 10)
  if (!Number.isFinite(price_cents) || price_cents < 0) return { ok: false, error: 'precio inválido' }

  const features = parseJsonObject(f.features)
  if (!features) return { ok: false, error: 'features debe ser un objeto JSON' }

  const limits = parseJsonObject(f.limits)
  if (!limits) return { ok: false, error: 'limits debe ser un objeto JSON' }

  const di = (f.data_isolation ?? 'shared') as DataIsolation
  if (!DATA_ISOLATION.includes(di)) return { ok: false, error: 'aislamiento inválido' }

  return {
    ok: true,
    value: {
      key,
      name,
      price_cents,
      currency: ((f.currency ?? 'COP').trim() || 'COP').toUpperCase(),
      features,
      limits,
      data_isolation: di,
      active: f.active !== 'false',
    },
  }
}

/**
 * HU-200 AC-3 · ¿La tienda está en el aislamiento que pide su plan? `upgrade` = el plan
 * pide más aislamiento (promover con scripts/promote-tenant.mjs); `downgrade` = la
 * tienda tiene más del que el plan cubre. PURA.
 */
export function isolationDrift(planIsolation: string | null | undefined, tenantIsolation: string | null | undefined): 'upgrade' | 'downgrade' | null {
  const rank = (v: string | null | undefined) => Math.max(0, (DATA_ISOLATION as readonly string[]).indexOf(v ?? 'shared'))
  const p = rank(planIsolation), t = rank(tenantIsolation)
  return p > t ? 'upgrade' : p < t ? 'downgrade' : null
}
