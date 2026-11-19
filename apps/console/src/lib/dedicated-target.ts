/**
 * HU-362 / HU-438 · Resolución del destino de datos de un tenant dedicado.
 *
 * Lee su `tenant_infra_config` (BD de plataforma) y descifra sus secretos por el
 * vault (AWS KMS). Centraliza KMS en el control plane: web/admin reciben el
 * destino ya resuelto y nunca manejan llaves de AWS.
 *
 * Mínimo privilegio: devuelve solo lo que el plano de tienda usa (url, anonKey,
 * jwtSecret). La service key del dedicado NO sale del control plane.
 *
 * Fail-closed: lanza si falta la config, no está `active` o faltan secretos.
 */
import { assertInfraConfig, isActiveInfraConfig, toDbTarget, type TenantInfraConfig } from '@merkiai/tenancy'
import { getSecretResolver } from '@/lib/vault'
import { getInfraConfigRow } from '@merkiai/database/platform/tenant-infra'

export interface StoreDbTarget {
  url: string
  anonKey: string
  jwtSecret?: string
}

/** `true` si el tenant vive en el clúster compartido. */
export function isSharedDbRef(dbRef: string | null | undefined): boolean {
  return !dbRef || dbRef === 'shared'
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function resolveDedicatedTarget(db: any, tenantId: string, dbRef: string): Promise<StoreDbTarget> {
  const { data: row, error } = await getInfraConfigRow(db, tenantId)
  if (error) throw new Error(`lectura de tenant_infra_config: ${error.message}`)
  if (!row) throw new Error(`tenant dedicado sin tenant_infra_config (db_ref ${dbRef})`)

  const cfg: TenantInfraConfig = {
    tenantId: row.tenant_id, dbRef: row.db_ref, dbUrl: row.db_url,
    baseUrl: row.base_url, sentryDsn: row.sentry_dsn, region: row.region,
    secretRefAnonKey: row.secret_ref_anon_key,
    secretRefServiceKey: row.secret_ref_service_key,
    secretRefJwtSecret: row.secret_ref_jwt_secret,
    status: row.status,
  }
  if (!isActiveInfraConfig(cfg)) throw new Error(`tenant_infra_config no activa (estado ${cfg.status})`)
  assertInfraConfig(cfg)

  const secrets = await getSecretResolver()(cfg)
  const t = toDbTarget(cfg, secrets)
  return { url: t.url, anonKey: t.anonKey, ...(t.jwtSecret ? { jwtSecret: t.jwtSecret } : {}) }
}
