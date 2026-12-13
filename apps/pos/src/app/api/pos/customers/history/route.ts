/** GET /api/pos/customers/history?customer= — HU-504 · compras recientes, puntos y saldo del cliente (en línea). */
import { NextRequest, NextResponse } from 'next/server'
import { posCustomerHistory } from '@merkiai/database'
import { authDevice, posError } from '@/lib/server/device'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const a = await authDevice(req)
  if ('res' in a) return a.res
  const ref = req.nextUrl.searchParams.get('customer')?.slice(0, 64)
  if (!ref) return posError(400, 'invalid', 'Indica el cliente.')
  const h = await posCustomerHistory(a.db, a.device, ref).catch(() => undefined)
  if (h === undefined) return posError(502, 'history_failed', 'No se pudo consultar el historial.')
  if (!h) return posError(404, 'not_found', 'Cliente no encontrado.')
  return NextResponse.json(h, { headers: { 'cache-control': 'no-store' } })
}
