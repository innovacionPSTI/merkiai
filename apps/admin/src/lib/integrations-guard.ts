/** HU-165 · acceso a Integraciones: configuración completa + permiso de datos (las llaves exponen datos). */
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { userCanAccess, userCanManageData } from '@/lib/roles'
import { getAdminDb } from '@/lib/admin-db'
import type { AdminUser } from '@/lib/auth'

export async function requireIntegrations(): Promise<{ user: AdminUser; db: ReturnType<typeof getAdminDb> } | { error: Response }> {
  const user = await getAdminUser()
  if (!user) return { error: NextResponse.json({ error: 'No autorizado' }, { status: 401 }) }
  if (!userCanAccess(user, 'configuracion') || !userCanManageData(user)) return { error: NextResponse.json({ error: 'Permisos insuficientes' }, { status: 403 }) }
  return { user, db: getAdminDb(user.tenantId) }
}
