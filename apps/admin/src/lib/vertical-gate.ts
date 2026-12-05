/**
 * E20–E22 · Acceso a los módulos del vertical servicios desde el panel:
 * sección de rol + entitlement del plan (falla abierto si no hay control plane,
 * igual que Ventas VIP; la RLS es la frontera de seguridad).
 */
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { userCanAccess } from '@/lib/roles'
import { getTenantEntitlements, resolveFeature } from '@/lib/entitlements'
import type { AdminSection } from '@/lib/roles'

export async function verticalAccess(section: AdminSection, feature: string) {
  const user = await getAdminUser()
  if (!user || !userCanAccess(user, section)) return null
  const { entitlements } = await getTenantEntitlements(user.tenantId).catch(() => ({ entitlements: null }))
  if (entitlements != null && !resolveFeature(entitlements, feature)) return null
  return { user, db: getAdminDb(user.tenantId) }
}
