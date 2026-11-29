/**
 * E20 · HU-311 · Planes de membresía/matrícula.
 *   GET  → planes   ·   POST → crear plan
 * Gated por la sección "clientes" + entitlement `membresias`.
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { listMembershipPlans, saveMembershipPlan, logAudit } from '@merkiai/database'
import { FEATURES } from '@merkiai/tenancy'
import { verticalAccess } from '@/lib/vertical-gate'

export async function GET() {
  const g = await verticalAccess('clientes', FEATURES.MEMBERSHIPS)
  if (!g) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  return NextResponse.json(await listMembershipPlans(g.db))
}

export async function POST(req: NextRequest) {
  const g = await verticalAccess('clientes', FEATURES.MEMBERSHIPS)
  if (!g) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const r = await saveMembershipPlan(g.db, g.user.tenantId, await req.json().catch(() => ({})))
  if ('error' in r) return NextResponse.json({ error: r.error }, { status: 422 })
  await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'membership_plan.create', entity: 'membership_plan', entityId: r.plan.id, summary: `Creó el plan ${r.plan.name}` }).catch(() => undefined)
  return NextResponse.json({ plan: r.plan })
}
