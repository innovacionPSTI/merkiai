/** GET /api/pos/value?customer=&code= — HU-485 · saldo a favor y tarjeta de regalo (en línea). */
import { NextRequest, NextResponse } from 'next/server'
import { posStoreValue } from '@merkiai/database'
import { authDevice, posError } from '@/lib/server/device'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const a = await authDevice(req)
  if ('res' in a) return a.res
  const customer = req.nextUrl.searchParams.get('customer')?.slice(0, 64) || null
  const code = req.nextUrl.searchParams.get('code')?.slice(0, 40) || null
  if (!customer && !code) return posError(400, 'invalid', 'Indica el cliente o el código de la tarjeta.')
  const currency = req.nextUrl.searchParams.get('currency')?.slice(0, 3) || null
  return NextResponse.json(await posStoreValue(a.db, a.device.tenantId, { customerId: customer, giftCardCode: code, currency }), { headers: { 'cache-control': 'no-store' } })
}
