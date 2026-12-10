/**
 * POST /api/pos/device/unpair { supervisorId } — HU-493 · el propio equipo se
 * desempareja (la caja vuelve a «Sin emparejar» y se puede emparejar en este u
 * otro equipo). Requiere un supervisor activo (su PIN se valida en la caja) y
 * que la caja no tenga un turno abierto. La caja ya vació su cola antes de llamar.
 */
import { NextRequest, NextResponse } from 'next/server'
import { unpairPosDevice, isActivePosSupervisor, logAudit } from '@merkiai/database'
import { authDevice, posError } from '@/lib/server/device'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const a = await authDevice(req)
  if ('res' in a) return a.res
  const body = (await req.json().catch(() => ({}))) as { supervisorId?: unknown }
  const supervisorId = Number(body.supervisorId)
  if (!(await isActivePosSupervisor(a.db, a.device.tenantId, supervisorId))) return posError(403, 'supervisor', 'Se requiere la autorización de un supervisor activo.')
  try {
    // La cola local ya se sincronizó: el contador del servidor puede estar desfasado.
    const r = await unpairPosDevice(a.db, a.device.tenantId, a.device.id, { checkPending: false })
    if (!r.ok) return posError(409, r.blocked, r.message)
  } catch (e) {
    return posError(400, 'invalid', e instanceof Error ? e.message : 'No se pudo desemparejar la caja.')
  }
  await logAudit(a.db, { tenantId: a.device.tenantId, actorEmail: `pos:${a.device.prefix}`, actorRole: 'pos', action: 'pos.device_unpair', entity: 'pos_device', entityId: a.device.id, summary: `Caja ${a.device.prefix} desemparejada desde el equipo`, metadata: { supervisorId } }).catch(() => undefined)
  return NextResponse.json({ ok: true }, { headers: { 'cache-control': 'no-store' } })
}
