/**
 * GET /api/v1/products — HU-165 · productos con variantes, precio y stock
 * (permiso `products:read`). ?limit &before &since
 */
import { NextRequest, NextResponse } from 'next/server'
import { apiListProducts } from '@merkiai/database'
import { authenticateApi, apiError, intParam, isoParam } from '@/lib/public-api'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const auth = await authenticateApi(req, 'products:read')
  if (!auth.ok) return auth.res
  const sp = req.nextUrl.searchParams
  try {
    const r = await apiListProducts(auth.db, auth.tenantId, { limit: intParam(sp.get('limit')) ?? 50, before: intParam(sp.get('before')), since: isoParam(sp.get('since')) })
    return NextResponse.json(r, { headers: { 'cache-control': 'no-store' } })
  } catch {
    return apiError(500, 'server_error', 'No se pudo consultar.')
  }
}
