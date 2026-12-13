/** GET /api/pos/pickups?q= — HU-501 · pedidos web con retiro en la sede de esta caja. */
import { NextRequest, NextResponse } from 'next/server'
import { listPosPickups } from '@merkiai/database'
import { authDevice, posError } from '@/lib/server/device'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const a = await authDevice(req)
  if ('res' in a) return a.res
  const q = req.nextUrl.searchParams.get('q')?.slice(0, 60) ?? ''
  const orders = await listPosPickups(a.db, a.device, q).catch(() => null)
  if (!orders) return posError(502, 'pickups_failed', 'No se pudieron consultar los pedidos.')
  return NextResponse.json({ orders }, { headers: { 'cache-control': 'no-store' } })
}
