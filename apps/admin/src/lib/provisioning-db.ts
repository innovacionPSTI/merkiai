/**
 * HU-438 · Cliente para operaciones de aprovisionamiento del control plane
 * (seed/purga de un tenant) que aún no tienen sesión del dueño.
 *
 * - Tenant en el clúster COMPARTIDO → service-role de la BD compartida (como antes).
 * - Tenant DEDICADO → cliente admin de la fábrica (`getAdminDb`), que se enruta
 *   a SU base con su JWT secret (RLS `*_admin_all` del tenant). Nunca toca la
 *   base compartida para un dedicado.
 * Fail-closed: si el destino no se puede resolver, lanza.
 */
import { createServerClient, type Db } from '@merkiai/database'
import { getAdminDb } from './admin-db'
import { getDbTargetResolver } from './db-target'

export async function getProvisioningDb(tenantId: string): Promise<{ db: Db; dedicated: boolean }> {
  const target = await getDbTargetResolver()(tenantId)
  if (target) return { db: getAdminDb(tenantId, 'provisioning') as unknown as Db, dedicated: true }
  return { db: createServerClient(), dedicated: false }
}
