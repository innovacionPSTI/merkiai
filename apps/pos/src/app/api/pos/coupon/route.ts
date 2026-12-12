/** GET /api/pos/coupon?code=&subtotal=&currency= — HU-499 · valida un cupón en línea. */
import { NextRequest, NextResponse } from 'next/server'
import { posCouponCheck } from '@merkiai/database'
import { authDevice, posError } from '@/lib/server/device'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const a = await authDevice(req)
  if ('res' in a) return a.res
  const code = req.nextUrl.searchParams.get('code')?.trim().slice(0, 60) ?? ''
  const subtotal = Number(req.nextUrl.searchParams.get('subtotal') ?? 0)
  const currency = req.nextUrl.searchParams.get('currency')?.slice(0, 3) || null
  if (!code || !(subtotal >= 0)) return posError(400, 'invalid', 'Indica el código del cupón.')
  const r = await posCouponCheck(a.db, code, subtotal, currency).catch(() => null)
  if (!r) return posError(502, 'coupon_failed', 'No se pudo validar el cupón; intenta de nuevo.')
  return NextResponse.json(r, { headers: { 'cache-control': 'no-store' } })
}
