/** GET /api/pos/bootstrap — HU-421 · réplica completa para la caja (catálogo, cajeros, mesas, clientes, configuración). */
import { NextRequest, NextResponse } from 'next/server'
import { buildPosBootstrap, touchPosDevice } from '@merkiai/database'
import { authDevice } from '@/lib/server/device'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const a = await authDevice(req)
  if ('res' in a) return a.res
  await touchPosDevice(a.db, a.device.id, { pending: Number(req.headers.get('merkiai-pos-pending') ?? NaN), appVersion: req.headers.get('merkiai-pos-app'), contract: a.contract }).catch(() => undefined)
  const data = await buildPosBootstrap(a.db, a.device, { dineIn: a.dineIn, credit: a.credit })
  return NextResponse.json(data, { headers: { 'cache-control': 'no-store' } })
}
