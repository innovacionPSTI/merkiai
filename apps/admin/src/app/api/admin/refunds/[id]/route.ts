/**
 * HU-107b · Acciones sobre un reembolso pendiente:
 *   POST { action: 'retry' }          → reintenta por la pasarela (misma clave)
 *   POST { action: 'mark_done', ref? } → confirma uno manual ya devuelto por fuera
 *   POST { action: 'mark_failed', note } → lo descarta (libera el monto)
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getOrderRefund, completeRefund, executeGatewayRefund, getRefundableOrder, logAudit } from '@merkiai/database'
import { refundAccess, orderGateway } from '@/lib/refunds-context'

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await refundAccess(true)
  if ('error' in g) return NextResponse.json({ error: g.error }, { status: g.status })
  const refundId = Number((await params).id)
  const refund = Number.isInteger(refundId) ? await getOrderRefund(g.db, g.user.tenantId, refundId) : null
  if (!refund) return NextResponse.json({ error: 'Reembolso no encontrado' }, { status: 404 })
  if (refund.status !== 'pending') return NextResponse.json({ error: 'El reembolso ya está cerrado.' }, { status: 400 })
  const body = (await req.json().catch(() => ({}))) as { action?: unknown; ref?: unknown; note?: unknown }
  const tenantId = g.user.tenantId
  let outcome = ''

  if (body.action === 'retry') {
    if (refund.method !== 'gateway') return NextResponse.json({ error: 'Solo se reintentan reembolsos por pasarela.' }, { status: 400 })
    const order = await getRefundableOrder(g.db, tenantId, refund.order_id)
    const gateway = order ? await orderGateway(g.db, tenantId, order.payment_method) : null
    if (!order?.payment_id || !gateway?.refund) return NextResponse.json({ error: 'La pasarela del pedido ya no está disponible; confírmalo como manual.' }, { status: 400 })
    outcome = (await executeGatewayRefund(g.db, tenantId, refund, order.payment_id, gateway)).status
  } else if (body.action === 'mark_done') {
    const ok = await completeRefund(g.db, { tenantId, refundId, status: 'succeeded', providerRef: typeof body.ref === 'string' ? body.ref.slice(0, 120) : null, provider: refund.method === 'manual' ? 'manual' : refund.provider })
    if (!ok) return NextResponse.json({ error: 'No se pudo confirmar.' }, { status: 500 })
    outcome = 'succeeded'
  } else if (body.action === 'mark_failed') {
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 300) : ''
    if (note.length < 3) return NextResponse.json({ error: 'Escribe por qué se descarta.' }, { status: 400 })
    const ok = await completeRefund(g.db, { tenantId, refundId, status: 'failed', error: note })
    if (!ok) return NextResponse.json({ error: 'No se pudo descartar.' }, { status: 500 })
    outcome = 'failed'
  } else {
    return NextResponse.json({ error: 'Acción no válida' }, { status: 400 })
  }
  await logAudit(g.db, { tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: `refund.${String(body.action)}`, entity: 'order', entityId: refund.order_id, summary: `Reembolso #${refundId}: ${outcome}`, metadata: { refundId, outcome } })
  return NextResponse.json({ status: outcome })
}
