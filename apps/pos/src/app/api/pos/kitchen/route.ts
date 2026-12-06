/** GET /api/pos/kitchen — HU-424 · comandas abiertas de la sede (pantalla de cocina, en línea). */
import { NextRequest, NextResponse } from 'next/server'
import { listKitchenTickets } from '@merkiai/database'
import { authDevice, posError } from '@/lib/server/device'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const a = await authDevice(req)
  if ('res' in a) return a.res
  if (!a.dineIn) return posError(403, 'plan', 'El plan no incluye el servicio en sala.')
  return NextResponse.json({ tickets: await listKitchenTickets(a.db, a.device.tenantId, a.device.locationId) }, { headers: { 'cache-control': 'no-store' } })
}
