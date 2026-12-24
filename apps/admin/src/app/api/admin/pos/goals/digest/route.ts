/**
 * POST /api/admin/pos/goals/digest — HU-526 · «Enviar ahora» el resumen de metas
 * del mes `{ period: 'YYYY-MM' }` (solo Admin; auditado). No cambia la fecha del
 * envío automático.
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { logAudit } from '@merkiai/database'
import { isGoalPeriod, goalPeriodOf } from '@merkiai/database/pos'
import { requirePos } from '@/lib/pos-guard'
import { sendGoalsDigest } from '@/lib/pos-goals-digest'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function POST(req: NextRequest) {
  const g = await requirePos(true)
  if ('error' in g) return g.error
  const b = ((await req.json().catch(() => null)) ?? {}) as { period?: unknown }
  if (!isGoalPeriod(b.period)) return NextResponse.json({ error: 'Mes inválido' }, { status: 400 })
  const r = await sendGoalsDigest(g.db, g.user.tenantId, b.period, b.period < goalPeriodOf(new Date()))
  if (r.skipped) return NextResponse.json({ error: r.skipped }, { status: 400 })
  await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'pos.goals_digest', entity: 'pos_goals', entityId: b.period, summary: `Resumen de metas enviado: ${r.advisors} asesor(es), ${r.supervisors} supervisor(es)` }).catch(() => undefined)
  return NextResponse.json(r)
}
