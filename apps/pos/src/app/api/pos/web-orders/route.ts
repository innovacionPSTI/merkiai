/** GET /api/pos/web-orders?number= — HU-502 · busca un pedido en línea para devolverlo en esta caja (en línea). */
import { NextRequest, NextResponse } from 'next/server'
import { findWebOrderForReturn } from '@merkiai/database'
import { authDevice, posError } from '@/lib/server/device'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const a = await authDevice(req)
  if ('res' in a) return a.res
  const number = (req.nextUrl.searchParams.get('number') ?? '').trim()
  if (!/^[A-Za-z0-9-]{3,30}$/.test(number)) return posError(400, 'invalid', 'Número de pedido inválido.')
  const order = await findWebOrderForReturn(a.db, a.device, number).catch(() => undefined)
  if (order === undefined) return posError(502, 'lookup_failed', 'No se pudo consultar el pedido.')
  return order ? NextResponse.json({ order }, { headers: { 'cache-control': 'no-store' } }) : posError(404, 'not_found', 'No encontramos ese pedido en línea.')
}
