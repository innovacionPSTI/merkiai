/**
 * GET /api/v1/orders — HU-165 · pedidos de la tienda (permiso `orders:read`).
 *   ?limit=1..100 &before=<cursor> &since=<ISO updated_at> &status=<estado>
 *   → { data: Order[], next_cursor }
 */
import { NextRequest, NextResponse } from 'next/server'
import { apiListOrders } from '@merkiai/database'
import { authenticateApi, apiError, intParam, isoParam } from '@/lib/public-api'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const auth = await authenticateApi(req, 'orders:read')
  if (!auth.ok) return auth.res
  const sp = req.nextUrl.searchParams
  try {
    const r = await apiListOrders(auth.db, auth.tenantId, { limit: intParam(sp.get('limit')) ?? 50, before: intParam(sp.get('before')), since: isoParam(sp.get('since')), status: sp.get('status') })
    return NextResponse.json(r, { headers: { 'cache-control': 'no-store' } })
  } catch {
    return apiError(500, 'server_error', 'No se pudo consultar.')
  }
}
