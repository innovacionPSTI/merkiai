/**
 * E25 · HU-523 · Metas por sede.
 *   GET    ?period=YYYY-MM          → avance de cada sede y cuadre con las metas de sus asesores
 *   PUT    { locationId, period, target }
 *   DELETE ?id=
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { listLocationGoals, saveLocationGoal, deleteLocationGoal, locationGoalLocation, logAudit } from '@merkiai/database'
import { validateLocationGoal, isGoalPeriod, locationInScope } from '@merkiai/database/pos'
import { requirePos, requirePosGoals, posGoalsAccess } from '@/lib/pos-guard'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const g = await requirePos()
  if ('error' in g) return g.error
  const period = req.nextUrl.searchParams.get('period') ?? ''
  if (!isGoalPeriod(period)) return NextResponse.json({ error: 'Mes inválido' }, { status: 400 })
  try {
    const access = await posGoalsAccess(g)
    return NextResponse.json({ ...(await listLocationGoals(g.db, g.user.tenantId, period)), scope: access === false ? 'none' : access })
  } catch {
    return NextResponse.json({ error: 'No se pudieron consultar las metas por sede.' }, { status: 500 })
  }
}

export async function PUT(req: NextRequest) {
  const g = await requirePosGoals()
  if ('error' in g) return g.error
  const v = validateLocationGoal(((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>)
  if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 })
  if (!locationInScope(v.goal.locationId, g.scope)) return NextResponse.json({ error: 'Esa sede no está entre las que administras.' }, { status: 403 })
  try {
    await saveLocationGoal(g.db, g.user.tenantId, v.goal)
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 })
  }
  await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'pos.location_goal', entity: 'location', entityId: v.goal.locationId, summary: `Meta de sede ${v.goal.period}: ${v.goal.target}`, metadata: { ...v.goal } }).catch(() => undefined)
  return NextResponse.json({ ok: true })
}

export async function DELETE(req: NextRequest) {
  const g = await requirePosGoals()
  if ('error' in g) return g.error
  const id = Number(req.nextUrl.searchParams.get('id'))
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'Meta inválida' }, { status: 400 })
  if (g.scope) {
    const loc = await locationGoalLocation(g.db, g.user.tenantId, id)
    if (loc == null) return NextResponse.json({ error: 'Meta inválida' }, { status: 404 })
    if (!locationInScope(loc, g.scope)) return NextResponse.json({ error: 'Esa sede no está entre las que administras.' }, { status: 403 })
  }
  try {
    await deleteLocationGoal(g.db, g.user.tenantId, id)
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 })
  }
  await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'pos.location_goal_delete', entity: 'pos_location_goal', entityId: id, summary: 'Meta de sede eliminada' }).catch(() => undefined)
  return NextResponse.json({ ok: true })
}
