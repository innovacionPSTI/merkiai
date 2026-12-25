/**
 * E29 · HU-530 · GET /api/admin/search?q= — resultados del buscador de comandos
 * (Ctrl+K): pedidos, clientes y productos de la tienda, solo de las secciones a
 * las que el usuario tiene acceso.
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { adminQuickSearch } from '@merkiai/database'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { userCanAccess } from '@/lib/roles'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const adminUser = await getAdminUser()
  if (!adminUser) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const scope = {
    orders: userCanAccess(adminUser, 'pedidos'),
    customers: userCanAccess(adminUser, 'clientes'),
    products: userCanAccess(adminUser, 'productos'),
  }
  const result = await adminQuickSearch(getAdminDb(adminUser.tenantId), adminUser.tenantId, req.nextUrl.searchParams.get('q'), scope)
  return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } })
}
