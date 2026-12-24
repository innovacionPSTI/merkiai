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
import { getPanelSupervisorScope } from '@merkiai/database'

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

/**
 * HU-524 · Escritura de metas y asesores: un Admin (permiso de datos) sin límite, o
 * un supervisor de sede (Punto de venta → Metas y comisiones → Supervisores de
 * sede) acotado a sus sedes (`scope`). Lectura: cualquiera con acceso al POS.
 */
export async function requirePosGoals(): Promise<(PosGuard & { scope: number[] | null }) | { error: Response }> {
  const g = await requirePos(false)
  if ('error' in g) return g
  if (userCanManageData(g.user)) return { ...g, scope: null }
  const scope = await getPanelSupervisorScope(g.db, g.user.tenantId, g.user.email).catch(() => null)
  if (!scope) return { error: NextResponse.json({ error: 'Permisos insuficientes' }, { status: 403 }) }
  return { ...g, scope }
}

/** ¿Qué puede editar este usuario en metas? `false` = solo lectura; `null` = todo; lista = sedes. */
export async function posGoalsAccess(g: PosGuard): Promise<false | null | number[]> {
  if (userCanManageData(g.user)) return null
  const scope = await getPanelSupervisorScope(g.db, g.user.tenantId, g.user.email).catch(() => null)
  return scope ?? false
}
