/**
 * E23 · HU-343 · guard de la intranet (grupos y archivos privados): usuario del
 * panel con la sección «contenido»; escribir exige poder gestionar datos.
 */
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { userCanAccess, userCanManageData } from '@/lib/roles'

export async function requirePortal(write = false) {
  const user = await getAdminUser()
  if (!user) return { error: NextResponse.json({ error: 'No autorizado' }, { status: 401 }) }
  if (!userCanAccess(user, 'contenido') || (write && !userCanManageData(user))) return { error: NextResponse.json({ error: 'Permisos insuficientes' }, { status: 403 }) }
  return { user, db: getAdminDb(user.tenantId) }
}
