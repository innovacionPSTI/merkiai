import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { restoreStockForOrder, resolveEmailConfig, logAudit, recordEmail, sendTemplatedEmail, updateOrderById } from '@merkiai/database'
import { reportAdminError } from '@/lib/report'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'

const NOTIFIABLE_STATUSES = new Set(['shipped', 'delivered', 'cancelled'])

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  let actor: { tenantId: string; role: string } | null = null
  try {
    const { id } = await params
    const adminUser = await getAdminUser()
    if (!adminUser) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    actor = adminUser
    const { status } = await req.json()
    const supabase = getAdminDb(adminUser.tenantId)

    const { data: order, error } = await updateOrderById(Number(id), { status, updated_at: new Date().toISOString() }, supabase)

    if (error) throw error

    // HU-146 · auditoría del cambio de estado.
    await logAudit(supabase, {
      tenantId: adminUser.tenantId, actorEmail: adminUser.email, actorRole: adminUser.role,
      action: 'order.status', entity: 'order', entityId: order?.order_number ?? id,
      summary: `Estado del pedido ${order?.order_number ?? id} → ${status}`, metadata: { status },
    })

    // Inventario: al cancelar un pedido se repone el stock descontado (idempotente)
    if (status === 'cancelled' && order) {
      await restoreStockForOrder(order.order_number).catch((e) => { console.error('[status] stock restore:', e); reportAdminError(e, 'order.status.restock', adminUser, { order: order.order_number }) })
    }

    // ── Email al cliente ────────────────────────────────────────────────────
    // Se AWAITea el envío: en Vercel serverless el trabajo "fire-and-forget"
    // después de responder NO está garantizado (la función se congela al devolver
    // la respuesta y el fetch a Resend puede no completarse → correos intermitentes).
    // Awaitear agrega ~1 s pero garantiza el envío; nunca tumba el cambio de estado.
    if (NOTIFIABLE_STATUSES.has(status) && order) {
      const ec = await resolveEmailConfig(supabase, adminUser.tenantId).catch(() => null)
      if (ec) {
        const emailConfig = { apiKey: ec.apiKey, fromEmail: ec.fromEmail, storeName: ec.storeName, emailProvider: ec.provider, credentials: ec.credentials }
        // HU-160 · usa la plantilla editable del tenant por estado (respeta el
        // toggle de activación). HU-162 · registra el resultado en email_log.
        // HU-110 · en retiro en tienda, "enviado" = listo para retiro y "entregado" = retirado.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const isPickupOrder = (order as any).fulfillment_method === 'pickup'
        const type = isPickupOrder && status === 'shipped' ? 'order.ready_for_pickup'
          : isPickupOrder && status === 'delivered' ? 'order.picked_up'
          : `order.${status}` // order.shipped | order.delivered | order.cancelled | ...
        try {
          const r = await sendTemplatedEmail(supabase, {
            tenantId: adminUser.tenantId,
            type,
            to: order.customer_email,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            locale: (order as any).locale ?? null,
            vars: {
              customer_name: order.customer_name,
              order_number: order.order_number,
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              tracking_url: (order as any).label_url ?? '',
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              carrier_name: (order as any).carrier_name ?? '',
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              pickup_place: String((order as any).shipping_addr?.address ?? '').replace(/^Retiro en tienda:\s*/, ''),
              status,
            },
          }, emailConfig)
          await recordEmail(supabase, { tenantId: adminUser.tenantId, to: order.customer_email, type, provider: ec.provider, status: r.status === 'sent' ? 'sent' : 'suppressed', entity: order.order_number })
        } catch (emailErr) {
          // HU-162 · reemplaza el `.catch` mudo: registra el fallo con trazabilidad.
          console.error('[status/route] email error:', emailErr instanceof Error ? emailErr.message : emailErr)
          await recordEmail(supabase, { tenantId: adminUser.tenantId, to: order.customer_email, type, provider: ec.provider, status: 'failed', entity: order.order_number, error: emailErr instanceof Error ? emailErr.message : String(emailErr) })
        }
      }
    }

    return NextResponse.json(order)
  } catch (err) {
    reportAdminError(err, 'order.status', actor)
    return NextResponse.json({ error: 'Error actualizando estado' }, { status: 500 })
  }
}
