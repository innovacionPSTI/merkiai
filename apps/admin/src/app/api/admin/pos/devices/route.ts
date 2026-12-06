/**
 * E25 · Cajas del POS.
 *   GET  → { devices, locations, limits }
 *   POST { locationId, name } → crea la caja (respeta límites por caja y por sede, HU-427)
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { listPosDevices, createPosDevice, posLimitCheck, listLocations, logAudit } from '@merkiai/database'
import { requirePos } from '@/lib/pos-guard'

export const dynamic = 'force-dynamic'

export async function GET() {
  const g = await requirePos()
  if ('error' in g) return g.error
  const [devices, locations] = await Promise.all([listPosDevices(g.db, g.user.tenantId), listLocations(g.db, { activeOnly: true }).catch(() => [])])
  return NextResponse.json({ devices, locations: locations.map((l) => ({ id: l.id, name: l.name })), limits: g.limits, dineIn: g.dineIn })
}

export async function POST(req: NextRequest) {
  const g = await requirePos(true)
  if ('error' in g) return g.error
  const body = (await req.json().catch(() => ({}))) as { locationId?: unknown; name?: unknown }
  const locationId = Number(body.locationId)
  if (!Number.isInteger(locationId) || locationId <= 0) return NextResponse.json({ error: 'Elige la sede de la caja.' }, { status: 400 })
  const devices = await listPosDevices(g.db, g.user.tenantId)
  const limit = posLimitCheck(devices, locationId, g.limits)
  if (limit) return NextResponse.json({ error: limit }, { status: 403 })
  try {
    const d = await createPosDevice(g.db, g.user.tenantId, { locationId, name: String(body.name ?? '') })
    await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'pos.device_create', entity: 'pos_device', entityId: d.id, summary: `Caja ${d.prefix} «${d.name}»` })
    return NextResponse.json({ device: d }, { status: 201 })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'No se pudo crear' }, { status: 400 })
  }
}
