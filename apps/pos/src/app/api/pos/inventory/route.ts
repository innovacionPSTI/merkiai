/** GET /api/pos/inventory?variants=1,2 — HU-508 · existencias esperadas en la sede de esta caja (para el conteo, en línea). */
import { NextRequest, NextResponse } from 'next/server'
import { posExpectedStock } from '@merkiai/database'
import { authDevice, posError } from '@/lib/server/device'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const a = await authDevice(req)
  if ('res' in a) return a.res
  const ids = (req.nextUrl.searchParams.get('variants') ?? '').split(',').map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0)
  if (!ids.length) return posError(400, 'invalid', 'Indica las variantes.')
  const expected = await posExpectedStock(a.db, a.device, ids).catch(() => null)
  if (!expected) return posError(502, 'inventory_failed', 'No se pudo consultar el inventario de la sede.')
  return NextResponse.json({ expected }, { headers: { 'cache-control': 'no-store' } })
}
