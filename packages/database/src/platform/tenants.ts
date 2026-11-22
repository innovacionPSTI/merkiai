/**
 * HU-439 · Registro de tenants, planes y presets en la BD de PLATAFORMA.
 * Solo la consola (service-role) usa estas funciones.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
type PDb = any
type Err = { message: string; code?: string } | null
type Row = any

// ── tenants ──────────────────────────────────────────────────────────────────

/** Columnas pedidas de un tenant por id (o `null`). */
export async function getTenant(db: PDb, id: string, columns = '*'): Promise<{ data: Row | null; error: Err }> {
  const { data, error } = await db.from('tenants').select(columns).eq('id', id).maybeSingle()
  return { data: data ?? null, error }
}

export async function listTenants(db: PDb, opts: { columns?: string; orderBy?: string; ascending?: boolean } = {}): Promise<{ data: Row[] | null; error: Err }> {
  const { data, error } = await db.from('tenants').select(opts.columns ?? '*').order(opts.orderBy ?? 'created_at', { ascending: opts.ascending ?? false })
  return { data: data ?? null, error }
}

/** id + nombre de todos los tenants (orden alfabético). */
export async function listTenantNames(db: PDb): Promise<Array<{ id: string; name: string | null }>> {
  const { data } = await db.from('tenants').select('id, name').order('name', { ascending: true })
  return data ?? []
}

export async function updateTenant(db: PDb, id: string, patch: Row): Promise<{ error: Err }> {
  const { error } = await db.from('tenants').update(patch).eq('id', id)
  return { error }
}

/** Actualiza y devuelve las columnas pedidas (o `null` si no existe). */
export async function updateTenantReturning(db: PDb, id: string, patch: Row, columns: string): Promise<{ data: Row | null; error: Err }> {
  const { data, error } = await db.from('tenants').update(patch).eq('id', id).select(columns).maybeSingle()
  return { data: data ?? null, error }
}

export async function insertTenant(db: PDb, row: Row, returning = 'id'): Promise<{ data: Row | null; error: Err }> {
  const { data, error } = await db.from('tenants').insert(row).select(returning).single()
  return { data: data ?? null, error }
}

export async function deleteTenant(db: PDb, id: string): Promise<{ error: Err }> {
  const { error } = await db.from('tenants').delete().eq('id', id)
  return { error }
}

export async function findTenantIdBySubdomain(db: PDb, subdomain: string): Promise<string | null> {
  const { data } = await db.from('tenants').select('id').eq('subdomain', subdomain).maybeSingle()
  return data?.id ?? null
}

export async function countTenantsOnPlan(db: PDb, plan: string): Promise<number> {
  const { count } = await db.from('tenants').select('id', { count: 'exact', head: true }).eq('plan', plan)
  return count ?? 0
}

// ── resolución host → tenant ─────────────────────────────────────────────────

const HOST_RE = /^[a-z0-9.-]{1,253}$/

/** Tenant con un dominio propio ACTIVO en `hosts` (tabla multi-dominio). */
export async function findTenantIdByActiveCustomDomain(db: PDb, hosts: string[]): Promise<string | null> {
  const { data } = await db.from('tenant_custom_domains').select('tenant_id').eq('status', 'active').in('domain', hosts).limit(1).maybeSingle()
  return data?.tenant_id ?? null
}

/**
 * Tenant por dominio propio (columna legacy) o por subdominio. Los valores
 * van dentro de un filtro `or(...)`: se exige charset de hostname (fail-closed).
 */
export async function findTenantByHostColumns(
  db: PDb,
  q: { host: string; bareHost: string; firstLabel?: string | null },
  columns: string,
): Promise<{ data: Row | null; error: Err }> {
  const parts = [q.host, q.bareHost, q.firstLabel ?? ''].filter(Boolean)
  if (parts.some((p) => !HOST_RE.test(p))) return { data: null, error: { message: 'host inválido' } }
  const orParts = [`primary_domain.eq.${q.host}`, `primary_domain.eq.${q.bareHost}`]
  if (q.firstLabel && q.firstLabel !== 'www') orParts.push(`subdomain.eq.${q.firstLabel}`)
  const { data, error } = await db.from('tenants').select(columns).or(orParts.join(',')).limit(1).maybeSingle()
  return { data: data ?? null, error }
}

/** Dominio primario activo del tenant en la tabla multi-dominio (o `null`). */
export async function getActivePrimaryCustomDomain(db: PDb, tenantId: string): Promise<string | null> {
  const { data } = await db.from('tenant_custom_domains').select('domain').eq('tenant_id', tenantId).eq('is_primary', true).eq('status', 'active').maybeSingle()
  return data?.domain ?? null
}

// ── planes ───────────────────────────────────────────────────────────────────

export async function getPlanRow(db: PDb, key: string, columns = 'features, limits, role_access'): Promise<Row | null> {
  const { data } = await db.from('plans').select(columns).eq('key', key).maybeSingle()
  return data ?? null
}

export async function listPlanRows(db: PDb, opts: { columns?: string; activeOnly?: boolean } = {}): Promise<Row[]> {
  let q = db.from('plans').select(opts.columns ?? '*')
  if (opts.activeOnly) q = q.eq('active', true)
  const { data } = await q.order('price_cents', { ascending: true })
  return data ?? []
}

export async function upsertPlanRow(db: PDb, row: Row): Promise<{ error: Err }> {
  const { error } = await db.from('plans').upsert(row, { onConflict: 'key' })
  return { error }
}

export async function deletePlanRow(db: PDb, key: string): Promise<void> {
  await db.from('plans').delete().eq('key', key)
}

// ── presets de nicho ─────────────────────────────────────────────────────────

export async function listPresetRows(db: PDb, columns: string): Promise<Row[]> {
  const { data } = await db.from('presets').select(columns).order('niche', { ascending: true }).order('name', { ascending: true })
  return data ?? []
}

export async function getPresetRow(db: PDb, key: string, columns: string): Promise<Row | null> {
  const { data } = await db.from('presets').select(columns).eq('key', key).maybeSingle()
  return data ?? null
}

export async function upsertPresetRow(db: PDb, row: Row): Promise<{ error: Err }> {
  const { error } = await db.from('presets').upsert(row, { onConflict: 'key' })
  return { error }
}

export async function deletePresetRow(db: PDb, key: string): Promise<void> {
  await db.from('presets').delete().eq('key', key)
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** HU-438 · Tenants activos con base dedicada (fuera del clúster compartido). */
export async function listDedicatedTenantIds(db: PDb): Promise<string[]> {
  const { data } = await db.from('tenants').select('id, db_ref').not('db_ref', 'is', null).neq('db_ref', 'shared').in('status', ['active', 'trialing', 'past_due'])
  return ((data ?? []) as Array<{ id: string }>).map((t) => t.id)
}
