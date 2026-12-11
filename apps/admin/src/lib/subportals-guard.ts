/**
 * E23 · HU-341 · guard de la gestión de sub-portales: requiere la función
 * `subportales` del plan (fail-open sin control plane, como el resto de módulos)
 * y, para escribir, un administrador del sitio.
 */
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { userCanAccess } from '@/lib/roles'
import { getTenantEntitlements, resolveFeature, FEATURES } from '@/lib/entitlements'

export async function requireSubportals(write = false) {
  const user = await getAdminUser()
  if (!user) return { error: NextResponse.json({ error: 'No autorizado' }, { status: 401 }) }
  if (!userCanAccess(user, 'contenido')) return { error: NextResponse.json({ error: 'Permisos insuficientes' }, { status: 403 }) }
  if (write && user.role !== 'admin' && user.role !== 'super_admin') return { error: NextResponse.json({ error: 'Solo un administrador gestiona los sub-portales.' }, { status: 403 }) }
  const { entitlements } = await getTenantEntitlements(user.tenantId).catch(() => ({ entitlements: null }))
  if (entitlements && !resolveFeature(entitlements, FEATURES.SUBPORTALS)) return { error: NextResponse.json({ error: 'Tu plan no incluye sub-portales.', code: 'feature', key: FEATURES.SUBPORTALS }, { status: 402 }) }
  return { user, db: getAdminDb(user.tenantId), entitlements }
}
