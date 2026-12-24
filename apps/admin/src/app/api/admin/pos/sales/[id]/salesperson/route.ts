/**
 * E25 · HU-522 · Corregir el asesor de una venta de la caja.
 *   PATCH { operatorId, reason } — solo ventas del mes actual o del anterior; motivo
 *   obligatorio; queda en Auditoría con el asesor anterior y el nuevo.
 *   HU-524: un supervisor de sede solo corrige ventas de sus sedes.
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { reassignSalesperson, logAudit } from '@merkiai/database'
import { requirePosGoals } from '@/lib/pos-guard'

export const dynamic = 'force-dynamic'

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requirePosGoals()
  if ('error' in g) return g.error
  const orderId = Number((await params).id)
  const b = ((await req.json().catch(() => null)) ?? {}) as { operatorId?: unknown; reason?: unknown }
  const operatorId = Number(b.operatorId)
  const reason = typeof b.reason === 'string' ? b.reason.trim().slice(0, 200) : ''
  if (!Number.isInteger(orderId) || orderId <= 0 || !Number.isInteger(operatorId) || operatorId <= 0) return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })
  if (reason.length < 3) return NextResponse.json({ error: 'Escribe el motivo del cambio.' }, { status: 400 })
  try {
    const r = await reassignSalesperson(g.db, g.user.tenantId, orderId, operatorId, new Date(), g.scope)
    await logAudit(g.db, {
      tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'pos.salesperson_change', entity: 'order', entityId: orderId,
      summary: `Asesor de la venta ${r.ticket ?? r.orderNumber}: ${r.from.name ?? '—'} → ${r.to.name}`, metadata: { from: r.from, to: r.to, reason },
    }).catch(() => undefined)
    return NextResponse.json({ ok: true, salesperson: r.to })
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 })
  }
}
