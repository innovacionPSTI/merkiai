/**
 * HU-145 · Revisión del riesgo de un pedido (decisión humana, auditada).
 *   PATCH { decision: 'legit' | 'hold' | 'pending', note? } — nunca cancela el pedido.
 *   POST  → recalcula el puntaje del pedido.
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { userCanAccess } from '@/lib/roles'
import { ensureOrderRisk, setOrderRiskReview, logAudit } from '@merkiai/database'

const DECISIONS = ['legit', 'hold', 'pending'] as const
const LABEL = { legit: 'legítimo', hold: 'retenido', pending: 'por revisar' } as const

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getAdminUser()
  if (!user) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  if (!userCanAccess(user, 'pedidos')) return NextResponse.json({ error: 'Permisos insuficientes' }, { status: 403 })
  const orderId = Number((await params).id)
  const body = (await req.json().catch(() => ({}))) as { decision?: string; note?: unknown }
  const decision = DECISIONS.find((d) => d === body.decision)
  if (!Number.isInteger(orderId) || !decision) return NextResponse.json({ error: 'Decisión no válida' }, { status: 400 })
  const db = getAdminDb(user.tenantId)
  const risk = await ensureOrderRisk(db, user.tenantId, [orderId])
  if (!risk.get(orderId)) return NextResponse.json({ error: 'Pedido no encontrado' }, { status: 404 })
  try {
    await setOrderRiskReview(db, user.tenantId, orderId, decision, user.email)
  } catch {
    return NextResponse.json({ error: 'No se pudo guardar la revisión' }, { status: 500 })
  }
  await logAudit(db, {
    tenantId: user.tenantId, actorEmail: user.email, actorRole: user.role, action: 'order.risk_review', entity: 'order', entityId: orderId,
    summary: `Pedido marcado como ${LABEL[decision]} (riesgo ${risk.get(orderId)!.score})`,
    metadata: { decision, score: risk.get(orderId)!.score, rules: risk.get(orderId)!.signals.map((s) => s.rule), note: typeof body.note === 'string' ? body.note.slice(0, 300) : undefined },
  })
  return NextResponse.json({ ok: true, review_status: decision })
}

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getAdminUser()
  if (!user) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  if (!userCanAccess(user, 'pedidos')) return NextResponse.json({ error: 'Permisos insuficientes' }, { status: 403 })
  const orderId = Number((await params).id)
  const risk = await ensureOrderRisk(getAdminDb(user.tenantId), user.tenantId, [orderId], { force: true })
  const r = risk.get(orderId)
  return r ? NextResponse.json(r) : NextResponse.json({ error: 'Pedido no encontrado' }, { status: 404 })
}
