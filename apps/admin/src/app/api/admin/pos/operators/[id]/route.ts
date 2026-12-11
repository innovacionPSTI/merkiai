/** E25 · HU-428 · Editar cajero: PATCH { name?, role?, pin?, active?, locationIds? } (el cambio llega a las cajas en su siguiente sincronización). */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { updatePosOperator, logAudit } from '@merkiai/database'
import { requirePos } from '@/lib/pos-guard'

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requirePos(true)
  if ('error' in g) return g.error
  const id = Number((await params).id)
  const b = (await req.json().catch(() => ({}))) as { name?: unknown; role?: unknown; pin?: unknown; active?: unknown; locationIds?: unknown }
  if (!Number.isInteger(id)) return NextResponse.json({ error: 'Cajero inválido' }, { status: 400 })
  try {
    await updatePosOperator(g.db, g.user.tenantId, id, {
      ...(typeof b.name === 'string' ? { name: b.name } : {}),
      ...(b.role === 'supervisor' || b.role === 'cashier' || b.role === 'seller' ? { role: b.role } : {}),
      ...(typeof b.pin === 'string' && b.pin ? { pin: b.pin } : {}),
      ...(typeof b.active === 'boolean' ? { active: b.active } : {}),
      ...(Array.isArray(b.locationIds) ? { locationIds: b.locationIds.map(Number).filter((n) => Number.isInteger(n) && n > 0) } : {}),
    })
    await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'pos.operator_update', entity: 'pos_operator', entityId: id, summary: [typeof b.role === 'string' ? `rol: ${b.role}` : null, Array.isArray(b.locationIds) ? 'sedes' : null, typeof b.name === 'string' ? 'nombre' : null, typeof b.pin === 'string' && b.pin ? 'PIN restablecido' : null, typeof b.active === 'boolean' ? (b.active ? 'activado' : 'desactivado') : null].filter(Boolean).join(' · ') || 'Cajero actualizado' })
    return NextResponse.json({ ok: true })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'No se pudo actualizar' }, { status: 400 })
  }
}
