/**
 * PATCH /api/admin/orders/[id]/payment-status
 *
 * Validación manual del pago por el administrador (HU-096). Para pedidos sin
 * pasarela en línea (`payment_method = 'manual'`) o como respaldo del operador.
 *
 * Seguridad: guard admin (super_admin/admin/vendedor); solo acepta 'approved' o
 * 'rejected'; nunca accesible desde el sitio público.
 */
import { applyStockForOrder, restoreStockForOrder, resolveEmailConfig, logAudit, recordEmail, sendTemplatedEmail, updateOrderById } from '@merkiai/database'
import { getAdminDb } from '@/lib/admin-db'
import type { Database } from '@merkiai/database'
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { reportAdminError } from '@/lib/report'
import { getAdminUser } from '@/lib/auth'

type OrderUpdate = Database['public']['Tables']['orders']['Update']

async function requireVendedor() {
  const user = await getAdminUser()
  if (!user) return { user: null, error: NextResponse.json({ error: 'No autorizado' }, { status: 401 }) }
  const allowed = ['super_admin', 'admin', 'vendedor']
  if (!allowed.includes(user.role)) {
    return { user: null, error: NextResponse.json({ error: 'Permisos insuficientes' }, { status: 403 }) }
  }
  return { user, error: null }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { user, error: authError } = await requireVendedor()
  if (authError) return authError

  const { id } = await params
  const orderId = Number(id)
  if (!Number.isFinite(orderId)) {
    return NextResponse.json({ error: 'ID inválido' }, { status: 400 })
  }

  const body = await req.json().catch(() => ({}))
  const payment_status = body.payment_status
  if (payment_status !== 'approved' && payment_status !== 'rejected') {
    return NextResponse.json({ error: 'payment_status debe ser "approved" o "rejected"' }, { status: 400 })
  }

  const supabase = getAdminDb(user!.tenantId)

  // Al aprobar, el pedido avanza a preparación (processing). Rechazar no avanza.
  const updatePayload: OrderUpdate = {
    payment_status,
    updated_at: new Date().toISOString(),
    ...(payment_status === 'approved' ? { status: 'processing' as const } : {}),
  }

  const { data: order, error } = await updateOrderById(orderId, updatePayload, supabase)

  if (error || !order) {
    if (error) reportAdminError(error, 'order.payment_status', user, { order_id: orderId })
    return NextResponse.json({ error: 'No se pudo actualizar el pedido' }, { status: 500 })
  }

  // HU-146 · auditoría de la validación manual de pago.
  await logAudit(supabase, {
    tenantId: user!.tenantId, actorEmail: user!.email, actorRole: user!.role,
    action: 'order.payment_status', entity: 'order', entityId: order.order_number,
    summary: `Pago del pedido ${order.order_number} → ${payment_status}`, metadata: { payment_status },
  })

  // Inventario (idempotente): aprobar descuenta stock; rechazar lo repone si estaba descontado
  if (payment_status === 'approved') {
    await applyStockForOrder(order.order_number).catch((e) => { console.error('[payment-status] stock:', e); reportAdminError(e, 'order.payment_status.stock', user, { order: order.order_number }) })
  } else {
    await restoreStockForOrder(order.order_number).catch((e) => { console.error('[payment-status] stock:', e); reportAdminError(e, 'order.payment_status.restock', user, { order: order.order_number }) })
  }

  // Email de confirmación al cliente. Se AWAITea: en serverless el trabajo tras
  // responder no está garantizado (la función se congela). Config instancia-first.
  if (payment_status === 'approved') {
    try {
      const ec = await resolveEmailConfig(supabase, user!.tenantId).catch(() => null)
      if (ec) {
        // HU-160 · plantilla editable de confirmación de pago (respeta el toggle).
        const r = await sendTemplatedEmail(supabase, {
          tenantId: user!.tenantId,
          type: 'payment.confirmed',
          to: order.customer_email,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          locale: (order as any).locale ?? null,
          vars: { customer_name: order.customer_name, order_number: order.order_number, total: (order as any).total ?? '' },
        }, { apiKey: ec.apiKey, fromEmail: ec.fromEmail, storeName: ec.storeName, emailProvider: ec.provider, credentials: ec.credentials })
        // HU-162 · registro del correo.
        await recordEmail(supabase, { tenantId: user!.tenantId, to: order.customer_email, type: 'payment.confirmed', provider: ec.provider, status: r.status === 'sent' ? 'sent' : 'suppressed', entity: order.order_number })
      }
    } catch (emailErr) {
      console.error('[payment-status] email error:', emailErr instanceof Error ? emailErr.message : emailErr)
      // HU-162 · registra el fallo (reemplaza el catch mudo).
      await recordEmail(supabase, { tenantId: user!.tenantId, to: order.customer_email, type: 'payment.confirmed', status: 'failed', entity: order.order_number, error: emailErr instanceof Error ? emailErr.message : String(emailErr) })
    }
  }

  return NextResponse.json({ payment_status: order.payment_status, status: order.status })
}
