/**
 * E17 · HU-198 · Tenants dedicados que envía la consola en los barridos internos.
 * Solo se aceptan con su contexto FIRMADO y vigente (`verifyTenantContexts`,
 * audiencia `admin`); una lista suelta de ids ya no basta (fail-closed). Cada
 * tenant aceptado se procesa con su propio cliente RLS (`getAdminDb`), que vuelve
 * a fijar el contexto de la tienda en la conexión.
 */
import { verifyTenantContexts } from '@merkiai/tenancy/tenant-context'
import { safeLog } from '@merkiai/database'

export async function verifiedDedicatedTenants(body: unknown, route: string): Promise<string[]> {
  const b = (body && typeof body === 'object' ? body : {}) as { dedicatedTenantContexts?: unknown; dedicatedTenantIds?: unknown }
  const { tenantIds, rejected } = await verifyTenantContexts(b.dedicatedTenantContexts, process.env.INTERNAL_API_SECRET, 'admin')
  if (rejected) safeLog('warn', 'internal-tenants', `${route}: ${rejected} contexto(s) de tenant rechazado(s)`, {})
  if (Array.isArray(b.dedicatedTenantIds) && b.dedicatedTenantIds.length && !b.dedicatedTenantContexts) {
    safeLog('warn', 'internal-tenants', `${route}: lista de tenants sin firma ignorada (HU-198)`, { count: b.dedicatedTenantIds.length })
  }
  return tenantIds
}
