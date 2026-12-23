import { NextRequest, NextResponse } from 'next/server'
import { resolveActivePayment, resolveEmailConfig, applyStockForOrder, markWebhookEventProcessed, findOrderByNumber, updateOrderByNumber } from '@merkiai/database'
import { resolveTenant } from '@/lib/tenant-context'
import { handleReceivableWebhook, isReceivableReference } from '@/lib/receivable-payments'
import { handleMembershipWebhook, isMembershipReference } from '@/lib/membership-payments'
import { canonicalSiteUrl as membershipSite } from '@/lib/base-url'
import { getMachineDb } from '@/lib/machine-db'
import { verifyWompiWebhook, isWompiTimestampFresh, mapWompiStatus } from '@/lib/wompi'
import { amountCoversOrder } from '@/lib/payment-guards'
import { sendOrderConfirmation, sendShippingNotification, buildEmailConfig, deliverStorefrontEmail } from '@/lib/email'
import { createShipmentForOrder } from '@/lib/shipping/shipments'
import type { Order, Database } from '@merkiai/database'

type OrderUpdate = Database['public']['Tables']['orders']['Update']

/**
 * Webhook de Wompi — evento transaction.updated
 * Docs: https://docs.wompi.co/docs/en/events
 *
 * Cabeceras:
 *   x-timestamp  — Unix timestamp en milisegundos
 *   x-checksum   — SHA256(payload + timestamp + eventsSecret)
 *
 * Las credenciales (events_secret) se cargan desde la tabla payment_config.
 */
export async function POST(req: NextRequest) {
  let rawBody: string
  try {
    rawBody = await req.text()
  } catch {
    return NextResponse.json({ error: 'Invalid body' }, { status: 400 })
  }

  // Wompi CO firma en el BODY (signature.properties/checksum + timestamp) y en el
  // header X-Event-Checksum. Se parsea primero y se verifica con esos datos.
  let event: Record<string, unknown>
  try {
    event = JSON.parse(rawBody)
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  const headerChecksum = req.headers.get('x-event-checksum') ?? undefined

  // Cargar credenciales desde la BD
  // HU-216: config del TENANT resuelto por host (URLs de callback por subdominio).
  const { tenantId } = await resolveTenant()
  // HU-227: cliente de máquina acotado por RLS (antes service-role). Todas las
  // lecturas/escrituras de la orden quedan acotadas al tenant del host.
  const supabase = getMachineDb(tenantId)
  // ADR-004: credenciales desde la instancia activa (fallback legacy interno).
  const active = await resolveActivePayment(supabase, tenantId).catch(() => null)
  const eventsSecret = active?.provider === 'wompi' ? (active.credentials.events_secret ?? '') : ''

  if (!verifyWompiWebhook(event, eventsSecret, headerChecksum)) {
    console.warn('[webhook/wompi] Firma inválida')
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }

  // Ventana de replay: rechaza eventos con timestamp (del body) fuera de ±5 min.
  if (!isWompiTimestampFresh(event.timestamp as number | undefined)) {
    console.warn('[webhook/wompi] Timestamp fuera de ventana (posible replay)')
    return NextResponse.json({ error: 'Stale timestamp' }, { status: 401 })
  }

  if (event.event !== 'transaction.updated') {
    return NextResponse.json({ ok: true })
  }

  const data = event.data as Record<string, unknown> | undefined
  const transaction = data?.transaction as Record<string, unknown> | undefined

  if (!transaction) return NextResponse.json({ ok: true })

  const reference = transaction.reference as string | undefined
  const wompiStatus = transaction.status as string | undefined
  const paymentId = transaction.id as string | undefined
  const amountInCents = typeof transaction.amount_in_cents === 'number' ? transaction.amount_in_cents : undefined

  if (!reference || !wompiStatus) return NextResponse.json({ ok: true })

  // E27 · HU-455 · abono de cartera pagado con enlace (referencia CXC-…), no un pedido.
  if (isReceivableReference(reference)) {
    return handleReceivableWebhook({ tenantId, provider: 'wompi', reference, approved: mapWompiStatus(wompiStatus) === 'approved', paymentId, amountCop: amountInCents != null ? amountInCents / 100 : null })
  }
  // E20 · HU-312/313 · cuota de membresía (MEM-…) o cobro de suscripción (MEMS-…), no un pedido.
  if (isMembershipReference(reference)) {
    return handleMembershipWebhook({ tenantId, provider: 'wompi', reference: reference, approved: mapWompiStatus(wompiStatus) === 'approved', paymentId, amount: amountInCents != null ? amountInCents / 100 : null, site: (await membershipSite(req)) })
  }

  // Idempotencia por id de evento: no reprocesar reintentos del mismo estado.
  const { duplicate } = await markWebhookEventProcessed('wompi', `${paymentId ?? reference}:${wompiStatus}`)
  if (duplicate) return NextResponse.json({ ok: true, idempotent: true })

  let paymentStatus = mapWompiStatus(wompiStatus)

  // Guarda anti-subpago: si el pago aprobado no cubre el total, no se aprueba.
  if (paymentStatus === 'approved') {
    const { data: ord } = await findOrderByNumber(reference, supabase, { columns: 'total' })
    const paidCop = amountInCents != null ? amountInCents / 100 : null
    if (ord && !amountCoversOrder(paidCop, ord.total)) {
      console.warn(`[webhook/wompi] SUBPAGO reference="${reference}" pagado=${paidCop} total=${ord.total}; se deja pendiente`)
      paymentStatus = 'pending'
    }
  }

  const updatePayload: OrderUpdate = {
    payment_status: paymentStatus,
    updated_at: new Date().toISOString(),
    ...(paymentId ? { payment_id: paymentId } : {}),
    ...(paymentStatus === 'approved' ? { status: 'processing' as const } : {}),
  }

  const { data: updatedOrder, error } = await updateOrderByNumber(reference, updatePayload, supabase, { required: true })

  if (error) {
    console.error('[webhook/wompi] Error actualizando orden:', error)
    return NextResponse.json({ ok: true, warning: 'order_not_updated' })
  }

  // Pago aprobado: confirmación + guía de envío
  if (paymentStatus === 'approved' && updatedOrder) {
    // Descuento de stock (idempotente) al confirmarse el pago
    await applyStockForOrder(reference)

    const ec = await resolveEmailConfig(supabase, tenantId).catch(() => null)
    const emailConfig = ec ? buildEmailConfig(ec.apiKey, ec.fromEmail, ec.storeName, ec.provider, ec.credentials) : null

    // Email de confirmación de pago
    if (emailConfig) {
      await deliverStorefrontEmail(supabase, { tenantId, type: 'order.confirmed', to: updatedOrder.customer_email, entity: reference, provider: ec?.provider }, () => sendOrderConfirmation(updatedOrder as unknown as Order, emailConfig))
    }

    // Generar guía Skydropx (no bloquea — falla silenciosa)
    const shipment = await createShipmentForOrder(reference, tenantId)
    if (shipment && emailConfig) {
      // Reload order para tener tracking_number actualizado
      const { data: shippedOrder } = await findOrderByNumber(reference, supabase, { required: true })
      if (shippedOrder?.tracking_number) {
        await deliverStorefrontEmail(supabase, { tenantId, type: 'order.shipped', to: updatedOrder.customer_email, entity: reference, provider: ec?.provider }, () =>
          sendShippingNotification(
            shippedOrder as unknown as Order & { tracking_number: string; carrier_name: string | null; label_url: string | null },
            emailConfig,
          ),
        )
      }
    }
  }

  return NextResponse.json({ ok: true })
}
