/** GET /api/pos/sales?ticket= — HU-423 · busca una venta de cualquier caja para devolverla (en línea). */
import { NextRequest, NextResponse } from 'next/server'
import { findPosSale } from '@merkiai/database'
import { authDevice, posError } from '@/lib/server/device'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const a = await authDevice(req)
  if ('res' in a) return a.res
  const ticket = req.nextUrl.searchParams.get('ticket') ?? ''
  if (!/^[A-Za-z0-9]{1,6}-\d{1,9}$/.test(ticket)) return posError(400, 'invalid', 'Número de tiquete inválido.')
  const sale = await findPosSale(a.db, a.device.tenantId, ticket)
  return sale ? NextResponse.json({ sale }) : posError(404, 'not_found', 'No encontramos esa venta.')
}
