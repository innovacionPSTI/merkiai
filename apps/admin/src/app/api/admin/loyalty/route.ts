/**
 * HU-167 · Programa de puntos (panel).
 *   GET → { program, summary }
 *   PUT { enabled, spendPerPoint, pointValue, minRedeemPoints } → { program }
 * Cambiar las reglas solo afecta compras futuras (lo ganado no se recalcula).
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getLoyaltyProgram, saveLoyaltyProgram, getLoyaltySummary, normalizeLoyaltyProgram, logAudit } from '@merkiai/database'
import { FEATURES } from '@merkiai/tenancy'
import { verticalAccess } from '@/lib/vertical-gate'
import { userCanManageData } from '@/lib/roles'

export const dynamic = 'force-dynamic'

export async function GET() {
  const g = await verticalAccess('clientes', FEATURES.LOYALTY)
  if (!g) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const program = await getLoyaltyProgram(g.db, g.user.tenantId)
  const summary = await getLoyaltySummary(g.db, g.user.tenantId, program).catch(() => null)
  return NextResponse.json({ program, summary })
}

export async function PUT(req: NextRequest) {
  const g = await verticalAccess('clientes', FEATURES.LOYALTY)
  if (!g) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  if (!userCanManageData(g.user)) return NextResponse.json({ error: 'No autorizado' }, { status: 403 })
  const v = normalizeLoyaltyProgram((await req.json().catch(() => ({}))) as Record<string, unknown>)
  if ('error' in v) return NextResponse.json({ error: v.error }, { status: 400 })
  const before = await getLoyaltyProgram(g.db, g.user.tenantId)
  await saveLoyaltyProgram(g.db, g.user.tenantId, v.value)
  await logAudit(g.db, {
    tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role,
    action: 'loyalty.program_update', entity: 'loyalty_program', summary: v.value.enabled ? 'Programa de puntos actualizado (activo)' : 'Programa de puntos actualizado (inactivo)',
    metadata: { before, after: v.value },
  })
  return NextResponse.json({ program: v.value })
}
