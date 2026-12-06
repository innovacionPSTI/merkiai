/**
 * HU-167 · Ajuste manual de puntos (auditado): POST { customerId, delta, note } → { balance }
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { adjustLoyaltyPoints, getLoyaltyBalance, logAudit } from '@merkiai/database'
import { FEATURES } from '@merkiai/tenancy'
import { verticalAccess } from '@/lib/vertical-gate'
import { userCanManageData } from '@/lib/roles'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const g = await verticalAccess('clientes', FEATURES.LOYALTY)
  if (!g) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  if (!userCanManageData(g.user)) return NextResponse.json({ error: 'No autorizado' }, { status: 403 })
  const body = (await req.json().catch(() => ({}))) as { customerId?: unknown; delta?: unknown; note?: unknown }
  const customerId = typeof body.customerId === 'string' && /^[0-9a-f-]{36}$/i.test(body.customerId) ? body.customerId : ''
  if (!customerId) return NextResponse.json({ error: 'Cliente inválido.' }, { status: 400 })
  const delta = Number(body.delta)
  const note = typeof body.note === 'string' ? body.note : ''
  try {
    await adjustLoyaltyPoints(g.db, g.user.tenantId, { customerId, delta, note, actor: g.user.email })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'No se pudo ajustar.' }, { status: 400 })
  }
  await logAudit(g.db, {
    tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role,
    action: 'loyalty.adjust', entity: 'customer', entityId: customerId, summary: `Ajuste de ${delta > 0 ? '+' : ''}${Math.trunc(delta)} puntos`, metadata: { delta: Math.trunc(delta), note: note.slice(0, 200) },
  })
  return NextResponse.json({ balance: await getLoyaltyBalance(g.db, g.user.tenantId, customerId) })
}
