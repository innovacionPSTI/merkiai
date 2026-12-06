/**
 * POST /api/pos/value/redeem { key, customerId?, giftCardId?, giftAmount, creditAmount }
 * HU-485 · canje atómico e idempotente de saldo a favor / tarjeta de regalo.
 * Si la venta no se completa, la caja envía un evento `value_void` que lo devuelve.
 */
import { NextRequest, NextResponse } from 'next/server'
import { posRedeemValue } from '@merkiai/database'
import { authDevice, posError } from '@/lib/server/device'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const a = await authDevice(req)
  if ('res' in a) return a.res
  const b = (await req.json().catch(() => null)) as { key?: unknown; customerId?: unknown; giftCardId?: unknown; giftAmount?: unknown; creditAmount?: unknown } | null
  const key = String(b?.key ?? '')
  const giftAmount = Number(b?.giftAmount ?? 0), creditAmount = Number(b?.creditAmount ?? 0)
  if (!/^[0-9a-f-]{36}$/i.test(key) || !(giftAmount >= 0) || !(creditAmount >= 0) || giftAmount + creditAmount <= 0) return posError(400, 'invalid', 'Datos del canje inválidos.')
  try {
    const r = await posRedeemValue(a.db, a.device, {
      key, giftAmount, creditAmount, customerId: typeof b?.customerId === 'string' ? b.customerId : null,
      giftCardId: Number.isInteger(Number(b?.giftCardId)) && Number(b?.giftCardId) > 0 ? Number(b?.giftCardId) : null,
    })
    return NextResponse.json(r)
  } catch {
    return posError(502, 'redeem_failed', 'No se pudo aplicar el saldo; intenta de nuevo.')
  }
}
