/** GET /api/v1/products/:id — HU-165 (permiso `products:read`). */
import { NextRequest, NextResponse } from 'next/server'
import { apiGetProduct } from '@merkiai/database'
import { authenticateApi, apiError, intParam } from '@/lib/public-api'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authenticateApi(req, 'products:read')
  if (!auth.ok) return auth.res
  const id = intParam((await params).id)
  if (!id) return apiError(400, 'bad_request', 'Id inválido.')
  const p = await apiGetProduct(auth.db, auth.tenantId, id).catch(() => null)
  return p ? NextResponse.json({ data: p }, { headers: { 'cache-control': 'no-store' } }) : apiError(404, 'not_found', 'Producto no encontrado.')
}
