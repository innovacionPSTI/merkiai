/**
 * E25 · HU-512 · Metas y comisiones por asesor.
 *   GET    ?period=YYYY-MM[&format=csv]  → avance y comisión de cada asesor
 *   PUT    { operatorId, period, target, commissionPct, bonusPct } → crea o actualiza
 *   POST   { copyFrom, period }           → copia las metas de otro mes
 *   DELETE ?id=
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { listPosGoals, upsertPosGoal, deletePosGoal, copyPosGoals, posGoalsToCsv, logAudit, listMarkets, defaultMarket, listPosOperators, canManageOperatorGoal, posGoalOperatorLocations } from '@merkiai/database'
import { validatePosGoal, isGoalPeriod, operatorInScope } from '@merkiai/database/pos'
import { currencyDecimals } from '@merkiai/i18n'
import { requirePos, requirePosGoals, posGoalsAccess } from '@/lib/pos-guard'

export const dynamic = 'force-dynamic'
const MISSING = 'Aplica la migración e17/123_pos_goals para usar metas y comisiones.'
const missing = (e: unknown) => /pos_goals/.test(String((e as Error)?.message ?? ''))

export async function GET(req: NextRequest) {
  const g = await requirePos()
  if ('error' in g) return g.error
  const period = req.nextUrl.searchParams.get('period') ?? ''
  if (!isGoalPeriod(period)) return NextResponse.json({ error: 'Mes inválido' }, { status: 400 })
  const market = defaultMarket(await listMarkets(g.db, g.user.tenantId).catch(() => []))
  try {
    const rows = await listPosGoals(g.db, g.user.tenantId, period, currencyDecimals((market.currency || 'COP').toUpperCase()))
    if (req.nextUrl.searchParams.get('format') === 'csv') {
      return new NextResponse(posGoalsToCsv(rows), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="metas-${period}.csv"` } })
    }
    // HU-524 · qué filas puede editar este usuario (Admin: todas; supervisor de sede: las de sus sedes).
    const access = await posGoalsAccess(g)
    const ops = access === false || access === null ? [] : await listPosOperators(g.db, g.user.tenantId)
    const locs = new Map(ops.map((o) => [o.id, o.location_ids]))
    return NextResponse.json({ rows: rows.map((r) => ({ ...r, editable: access === null ? true : access === false ? false : operatorInScope(locs.get(r.operatorId) ?? null, access) })), scope: access === false ? 'none' : access })
  } catch (e) {
    return NextResponse.json({ error: missing(e) ? MISSING : 'No se pudieron consultar las metas.' }, { status: missing(e) ? 409 : 500 })
  }
}

export async function PUT(req: NextRequest) {
  const g = await requirePosGoals()
  if ('error' in g) return g.error
  const v = validatePosGoal(((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>)
  if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 })
  if (!(await canManageOperatorGoal(g.db, g.user.tenantId, v.goal.operatorId, g.scope))) return NextResponse.json({ error: 'Ese asesor no es de las sedes que administras.' }, { status: 403 })
  try {
    await upsertPosGoal(g.db, g.user.tenantId, v.goal)
  } catch (e) {
    return NextResponse.json({ error: missing(e) ? MISSING : (e as Error).message }, { status: 400 })
  }
  await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'pos.goal', entity: 'pos_operator', entityId: v.goal.operatorId, summary: `Meta ${v.goal.period}: ${v.goal.target} (${v.goal.commissionPct} % + ${v.goal.bonusPct} %)`, metadata: { ...v.goal } }).catch(() => undefined)
  return NextResponse.json({ ok: true })
}

export async function POST(req: NextRequest) {
  const g = await requirePos(true)
  if ('error' in g) return g.error
  const b = ((await req.json().catch(() => null)) ?? {}) as { copyFrom?: unknown; period?: unknown }
  if (!isGoalPeriod(b.copyFrom) || !isGoalPeriod(b.period) || b.copyFrom === b.period) return NextResponse.json({ error: 'Meses inválidos' }, { status: 400 })
  try {
    const copied = await copyPosGoals(g.db, g.user.tenantId, b.copyFrom, b.period)
    return NextResponse.json({ copied })
  } catch (e) {
    return NextResponse.json({ error: missing(e) ? MISSING : 'No se pudieron copiar las metas.' }, { status: 400 })
  }
}

export async function DELETE(req: NextRequest) {
  const g = await requirePosGoals()
  if ('error' in g) return g.error
  const id = Number(req.nextUrl.searchParams.get('id'))
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'Meta inválida' }, { status: 400 })
  if (g.scope) {
    const o = await posGoalOperatorLocations(g.db, g.user.tenantId, id)
    if (!o.found) return NextResponse.json({ error: 'Meta inválida' }, { status: 404 })
    if (!operatorInScope(o.locations, g.scope)) return NextResponse.json({ error: 'Ese asesor no es de las sedes que administras.' }, { status: 403 })
  }
  await deletePosGoal(g.db, g.user.tenantId, id)
  await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'pos.goal_delete', entity: 'pos_goal', entityId: id, summary: 'Meta eliminada' }).catch(() => undefined)
  return NextResponse.json({ ok: true })
}
