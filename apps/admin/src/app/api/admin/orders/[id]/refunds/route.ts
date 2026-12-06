/**
 * HU-107b · Reembolsos de un pedido.
 *   GET  → { refunds, available, methods, currency }
 *   POST { amount, method, reason, note?, returnId?, key } → registra y, si es
 *        por pasarela, lo ejecuta en el acto (con la clave como idempotencia).
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { registerRefund, getOrderRefund, executeGatewayRefund, validateRefundRequest, logAudit } from '@merkiai/database'
import { refundAccess, refundState } from '@/lib/refunds-context'

export const dynamic = 'force-dynamic'

const id = async (params: Promise<{ id: string }>) => { const n = Number((await params).id); return Number.isInteger(n) && n > 0 ? n : null }

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await refundAccess(false)
  if ('error' in g) return NextResponse.json({ error: g.error }, { status: g.status })
  const orderId = await id(params)
  const s = orderId ? await refundState(g.db, g.user.tenantId, orderId) : null
  if (!s) return NextResponse.json({ error: 'Pedido no encontrado' }, { status: 404 })
  return NextResponse.json({ refunds: s.refunds, available: s.available, methods: s.methods, currency: s.order.currency ?? 'COP', paymentStatus: s.order.payment_status })
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await refundAccess(true)
  if ('error' in g) return NextResponse.json({ error: g.error }, { status: g.status })
  const orderId = await id(params)
  const s = orderId ? await refundState(g.db, g.user.tenantId, orderId) : null
  if (!orderId || !s) return NextResponse.json({ error: 'Pedido no encontrado' }, { status: 404 })
  if (s.order.payment_status !== 'approved') return NextResponse.json({ error: 'Solo se reembolsan pedidos con pago aprobado.' }, { status: 400 })
  const body = (await req.json().catch(() => ({}))) as { amount?: unknown; method?: unknown; reason?: unknown; note?: unknown; returnId?: unknown; key?: unknown }
  const v = validateRefundRequest(body, s.available, s.methods)
  if ('error' in v) return NextResponse.json({ error: v.error }, { status: 400 })
  const key = typeof body.key === 'string' && /^[A-Za-z0-9_-]{8,100}$/.test(body.key) ? body.key : ''
  if (!key) return NextResponse.json({ error: 'Falta la clave del intento.' }, { status: 400 })

  const r = await registerRefund(g.db, {
    tenantId: g.user.tenantId, orderId, amount: v.amount, method: v.method, idempotencyKey: key,
    returnId: Number.isInteger(Number(body.returnId)) && Number(body.returnId) > 0 ? Number(body.returnId) : null,
    reason: v.reason, note: typeof body.note === 'string' ? body.note : null, actor: g.user.email,
  })
  if (!r.ok) {
    const msg: Record<string, string> = { amount: 'El monto supera lo disponible para reembolsar.', not_paid: 'Solo se reembolsan pedidos con pago aprobado.', no_customer: 'El pedido no tiene un cliente registrado para abonar saldo a favor.', currency: 'El saldo a favor solo aplica a pedidos en la moneda de la tienda.' }
    return NextResponse.json({ error: msg[r.reason] ?? 'No se pudo registrar el reembolso.' }, { status: 400 })
  }

  let outcome: string = r.status
  if (v.method === 'gateway' && !r.duplicate && s.gateway && s.order.payment_id) {
    const refund = await getOrderRefund(g.db, g.user.tenantId, r.id)
    if (refund) outcome = (await executeGatewayRefund(g.db, g.user.tenantId, refund, s.order.payment_id, s.gateway)).status
  }
  if (!r.duplicate) {
    await logAudit(g.db, {
      tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'refund.create', entity: 'order', entityId: orderId,
      summary: `Reembolso ${v.method} por ${v.amount} (${outcome})`, metadata: { refundId: r.id, amount: v.amount, method: v.method, outcome, reason: v.reason },
    })
  }
  return NextResponse.json({ id: r.id, status: outcome }, { status: 201 })
}
