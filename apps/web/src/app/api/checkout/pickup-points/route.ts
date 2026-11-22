import { NextRequest, NextResponse } from 'next/server'
import { getStoreConfig, pickupAvailability } from '@merkiai/database'
import { getMachineDb } from '@/lib/machine-db'
import { resolveTenant } from '@/lib/tenant-context'

export const dynamic = 'force-dynamic'

/**
 * POST /api/checkout/pickup-points — HU-110/181 · puntos de retiro de la tienda
 * con la disponibilidad del carrito en cada uno. Body: `{ items: [{ variant_id, qty }] }`.
 * Respuesta: `{ enabled, points: [{ id, name, address, city, instructions, hours, available }] }`.
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { items?: unknown }
  const lines = Array.isArray(body.items)
    ? body.items.slice(0, 100).map((i) => ({ variant_id: Number((i as { variant_id?: unknown })?.variant_id), qty: Math.floor(Number((i as { qty?: unknown })?.qty)) }))
        .filter((l) => Number.isFinite(l.variant_id) && l.variant_id > 0 && l.qty > 0)
    : []
  try {
    const { tenantId } = await resolveTenant()
    const db = getMachineDb(tenantId)
    const cfg = await getStoreConfig(db, tenantId)
    if (!cfg.pickup_enabled) return NextResponse.json({ enabled: false, points: [] })
    const points = await pickupAvailability(db, lines)
    return NextResponse.json({ enabled: points.length > 0, points })
  } catch {
    return NextResponse.json({ enabled: false, points: [] })
  }
}
