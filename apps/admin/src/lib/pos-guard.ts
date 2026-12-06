/**
 * E25 · Acceso al POS desde el panel: sección Pedidos + feature `pos` del plan
 * (falla abierto sin control plane, como los demás módulos); escribir exige
 * permiso de datos.
 */
import { NextResponse } from '@/lib/api-response'
import { getAdminUser, type AdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { userCanAccess, userCanManageData } from '@/lib/roles'
import { getTenantEntitlements, resolveFeature, resolveLimit, FEATURES, LIMITS } from '@/lib/entitlements'
import type { PlanEntitlements } from '@merkiai/tenancy'

export interface PosGuard { user: AdminUser; db: ReturnType<typeof getAdminDb>; entitlements: PlanEntitlements | null; dineIn: boolean; limits: { maxDevices: number | null; maxLocations: number | null } }

export async function requirePos(write = false): Promise<PosGuard | { error: Response }> {
  const user = await getAdminUser()
  if (!user) return { error: NextResponse.json({ error: 'No autorizado' }, { status: 401 }) }
  if (!userCanAccess(user, 'pedidos') || (write && !userCanManageData(user))) return { error: NextResponse.json({ error: 'Permisos insuficientes' }, { status: 403 }) }
  const { entitlements } = await getTenantEntitlements(user.tenantId).catch(() => ({ entitlements: null }))
  if (entitlements != null && !resolveFeature(entitlements, FEATURES.POS)) return { error: NextResponse.json({ error: 'Tu plan no incluye el punto de venta.' }, { status: 403 }) }
  const lim = (k: string) => (entitlements ? (resolveLimit(entitlements, k) as number | null) : null)
  return {
    user, db: getAdminDb(user.tenantId), entitlements,
    dineIn: entitlements == null ? true : resolveFeature(entitlements, FEATURES.POS_DINEIN),
    limits: { maxDevices: lim(LIMITS.POS_DEVICES), maxLocations: lim(LIMITS.POS_LOCATIONS) },
  }
}
