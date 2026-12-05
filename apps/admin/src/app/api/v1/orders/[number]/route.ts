/** GET /api/v1/orders/:order_number — HU-165 (permiso `orders:read`). */
import { NextRequest, NextResponse } from 'next/server'
import { apiGetOrder } from '@merkiai/database'
import { authenticateApi, apiError } from '@/lib/public-api'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest, { params }: { params: Promise<{ number: string }> }) {
  const auth = await authenticateApi(req, 'orders:read')
  if (!auth.ok) return auth.res
  const { number } = await params
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(number)) return apiError(400, 'bad_request', 'Número de pedido inválido.')
  const order = await apiGetOrder(auth.db, auth.tenantId, number).catch(() => null)
  return order ? NextResponse.json({ data: order }, { headers: { 'cache-control': 'no-store' } }) : apiError(404, 'not_found', 'Pedido no encontrado.')
}
