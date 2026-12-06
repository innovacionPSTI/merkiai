/** GET /api/pos/stock?variants=1,2 — HU-482 · disponible por sede de unas variantes (en línea). */
import { NextRequest, NextResponse } from 'next/server'
import { posStockByLocation } from '@merkiai/database'
import { authDevice, posError } from '@/lib/server/device'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const a = await authDevice(req)
  if ('res' in a) return a.res
  const ids = (req.nextUrl.searchParams.get('variants') ?? '').split(',').map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0)
  if (!ids.length) return posError(400, 'invalid', 'Indica las variantes.')
  return NextResponse.json({ stock: await posStockByLocation(a.db, a.device.tenantId, ids) }, { headers: { 'cache-control': 'no-store' } })
}
