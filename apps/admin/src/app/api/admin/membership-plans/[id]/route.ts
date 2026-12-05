/** E20 · HU-311 · editar un plan (los cambios de monto aplican a las cuotas futuras). */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { saveMembershipPlan, logAudit } from '@merkiai/database'
import { FEATURES } from '@merkiai/tenancy'
import { verticalAccess } from '@/lib/vertical-gate'

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await verticalAccess('clientes', FEATURES.MEMBERSHIPS)
  if (!g) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const id = Number((await params).id)
  const r = await saveMembershipPlan(g.db, g.user.tenantId, await req.json().catch(() => ({})), id)
  if ('error' in r) return NextResponse.json({ error: r.error }, { status: 422 })
  await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'membership_plan.update', entity: 'membership_plan', entityId: id, summary: `Editó el plan ${r.plan.name}` }).catch(() => undefined)
  return NextResponse.json({ plan: r.plan })
}
