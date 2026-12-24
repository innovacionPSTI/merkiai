/** E25 · HU-428 · Cajeros: GET lista (sin PIN) · POST { name, role, pin, locationIds? } */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { listPosOperators, createPosOperator, listOperatorEmails, logAudit } from '@merkiai/database'
import { userCanManageData } from '@/lib/roles'
import { requirePos } from '@/lib/pos-guard'

export const dynamic = 'force-dynamic'

export async function GET() {
  const g = await requirePos()
  if ('error' in g) return g.error
  const ops = await listPosOperators(g.db, g.user.tenantId)
  // HU-526 · el correo del asesor (dato personal) solo lo ve quien administra.
  if (!userCanManageData(g.user)) return NextResponse.json({ operators: ops })
  const emails = await listOperatorEmails(g.db, g.user.tenantId)
  return NextResponse.json({ operators: ops.map((o) => ({ ...o, email: emails.get(o.id) ?? null })) })
}

export async function POST(req: NextRequest) {
  const g = await requirePos(true)
  if ('error' in g) return g.error
  const b = (await req.json().catch(() => ({}))) as { name?: unknown; role?: unknown; pin?: unknown; locationIds?: unknown }
  try {
    const op = await createPosOperator(g.db, g.user.tenantId, {
      name: String(b.name ?? ''), role: b.role === 'supervisor' ? 'supervisor' : b.role === 'seller' ? 'seller' : 'cashier', pin: String(b.pin ?? ''),
      locationIds: Array.isArray(b.locationIds) ? b.locationIds.map(Number).filter((n) => Number.isInteger(n) && n > 0) : null,
    })
    await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'pos.operator_create', entity: 'pos_operator', entityId: op.id, summary: `${op.role === 'supervisor' ? 'Supervisor' : op.role === 'seller' ? 'Asesor' : 'Cajero'} «${op.name}»` })
    return NextResponse.json({ operator: op }, { status: 201 })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'No se pudo crear' }, { status: 400 })
  }
}
