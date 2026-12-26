/**
 * HU-439 · Config de infraestructura por tenant (`tenant_infra_config`) en la BD
 * de plataforma: destino de datos dedicado y referencias de secretos del vault.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
type PDb = any
type Row = Record<string, any>

const LIST_COLS = 'tenant_id, db_ref, db_url, base_url, sentry_dsn, region, status, updated_at, secret_ref_anon_key, secret_ref_service_key, secret_ref_jwt_secret'
const FULL_COLS = 'tenant_id, db_ref, db_url, base_url, sentry_dsn, region, secret_ref_anon_key, secret_ref_service_key, secret_ref_jwt_secret, status'

export async function listInfraConfigRows(db: PDb): Promise<Row[]> {
  // HU-200 AC-7 · con costos (plataforma/18); sin la migración, sin ellos.
  const withCost = await db.from('tenant_infra_config').select(`${LIST_COLS}, monthly_cost_cents, cost_currency`).order('updated_at', { ascending: false })
  if (!withCost.error) return withCost.data ?? []
  const { data } = await db.from('tenant_infra_config').select(LIST_COLS).order('updated_at', { ascending: false })
  return data ?? []
}

/** Fila completa del tenant (para resolver su destino dedicado). */
export async function getInfraConfigRow(db: PDb, tenantId: string): Promise<{ data: Row | null; error: { message: string } | null }> {
  const { data, error } = await db.from('tenant_infra_config').select(FULL_COLS).eq('tenant_id', tenantId).maybeSingle()
  return { data: data ?? null, error }
}

export async function getInfraSecretRefRow(db: PDb, tenantId: string): Promise<Row | null> {
  const { data } = await db.from('tenant_infra_config').select('secret_ref_anon_key, secret_ref_service_key, secret_ref_jwt_secret').eq('tenant_id', tenantId).maybeSingle()
  return data ?? null
}

export async function patchInfraConfig(db: PDb, tenantId: string, patch: Row): Promise<{ error?: string }> {
  const { error } = await db.from('tenant_infra_config').update({ ...patch, updated_at: new Date().toISOString() }).eq('tenant_id', tenantId)
  return { error: error?.message }
}

export async function upsertInfraConfig(db: PDb, value: Row): Promise<{ error?: string }> {
  const { error } = await db.from('tenant_infra_config').upsert({ ...value, updated_at: new Date().toISOString() }, { onConflict: 'tenant_id' })
  if (error && /monthly_cost_cents|cost_currency/.test(error.message)) return { error: 'Para guardar el costo aplica la migración de plataforma 18_infra_costs.' }
  return { error: error?.message }
}

export async function deleteInfraConfig(db: PDb, tenantId: string): Promise<void> {
  await db.from('tenant_infra_config').delete().eq('tenant_id', tenantId)
}
/* eslint-enable @typescript-eslint/no-explicit-any */
