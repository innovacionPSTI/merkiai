import { NextRequest, NextResponse } from 'next/server'
import { resolveActivePayment, resolveEmailConfig, BoldGateway, applyStockForOrder, markWebhookEventProcessed, findOrderByNumber, updateOrderByNumber } from '@merkiai/database'
import { resolveTenant } from '@/lib/tenant-context'
import { handleReceivableWebhook, isReceivableReference } from '@/lib/receivable-payments'
import { handleMembershipWebhook, isMembershipReference } from '@/lib/membership-payments'
import { canonicalSiteUrl as membershipSite } from '@/lib/base-url'
import { getMachineDb } from '@/lib/machine-db'
import { amountCoversOrder } from '@/lib/payment-guards'
import { sendOrderConfirmation, buildEmailConfig, deliverStorefrontEmail } from '@/lib/email'
import { createShipmentForOrder } from '@/lib/shipping/shipments'
import type { Order, Database } from '@merkiai/database'

type OrderUpdate = Database['public']['Tables']['orders']['Update']

/**
 * Webhook de Bold — confirmación de pago (POST JSON, CloudEvents).
 * Doc: https://developers.bold.co/webhook
 *
 * Seguridad: se verifica la firma HMAC-SHA256(base64(body)) contra el header
 * `x-bold-signature` ANTES de tocar cualquier estado. En sandbox la llave secreta
 * es un string vacío. Idempotente: reintentos de un pago ya aprobado responden 200.
 *
 * Correlación del pedido: `data.metadata.reference` = order_number.
 * Eventos: SALE_APPROVED, SALE_REJECTED, VOID_APPROVED, VOID_REJECTED.
 */
export async function POST(req: NextRequest) {
  let rawBody: string
  try {
    rawBody = await req.text()
  } catch {
    return NextResponse.json({ error: 'Invalid body' }, { status: 400 })
  }

  // HU-216: el webhook resuelve el TENANT por su host (el checkout configura las
  // URLs de callback con el subdominio del tenant) → carga la config de pago de
  // ESE tenant, no la del default.
  const { tenantId } = await resolveTenant()
  const supabase = getMachineDb(tenantId) // HU-227: RLS por tenant (antes service-role)
  // ADR-004: credenciales desde la instancia activa (fallback legacy interno).
  const active = await resolveActivePayment(supabase, tenantId).catch(() => null)
  if (!active || active.provider !== 'bold' || !active.credentials.api_key) {
    console.warn('[webhook/bold] Bold no es la pasarela activa o no está configurado')
    return NextResponse.json({ error: 'Gateway not configured' }, { status: 503 })
  }

  const gateway = new BoldGateway({
    apiKey:    active.credentials.api_key,
    secretKey: active.credentials.secret_key ?? '',
    sandbox:   (active.settings.sandbox as boolean | undefined) ?? true,
  })

  // 1) Verificar firma ANTES de cualquier cambio de estado
  const signature = req.headers.get('x-bold-signature')
  if (!gateway.verifyWebhook(rawBody, { 'x-bold-signature': signature })) {
    console.warn('[webhook/bold] Firma inválida')
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }

  const webhookData = gateway.extractWebhookData(rawBody)
  if (!webhookData) {
    return NextResponse.json({ ok: true })
  }

  const { orderReference, rawStatus, paymentId, amountCop } = webhookData
  let paymentStatus = gateway.mapStatus(rawStatus)

  // E27 · HU-455 · abono de cartera pagado con enlace (referencia CXC-…), no un pedido.
  if (isReceivableReference(orderReference)) {
    return handleReceivableWebhook({ tenantId, provider: 'bold', reference: orderReference, approved: paymentStatus === 'approved', paymentId, amountCop })
  }
  // E20 · HU-312/313 · cuota de membresía (MEM-…) o cobro de suscripción (MEMS-…), no un pedido.
  if (isMembershipReference(orderReference)) {
    return handleMembershipWebhook({ tenantId, provider: 'bold', reference: orderReference, approved: paymentStatus === 'approved', paymentId, amount: amountCop, site: (await membershipSite(req)) })
  }

  // Idempotencia por id de evento (no reprocesar reintentos del mismo evento).
  const { duplicate } = await markWebhookEventProcessed('bold', `${orderReference}:${rawStatus}:${paymentId ?? ''}`)
  if (duplicate) return NextResponse.json({ ok: true, idempotent: true })

  // 2) Idempotencia: si el pago ya estaba aprobado y llega otro SALE_APPROVED, no reprocesar
  const { data: existing } = await findOrderByNumber(orderReference, supabase, { columns: 'payment_status, total', required: true })

  if (existing?.payment_status === 'approved' && paymentStatus === 'approved') {
    return NextResponse.json({ ok: true, idempotent: true })
  }

  // Guarda anti-subpago: el monto viene del payload firmado de Bold.
  if (paymentStatus === 'approved' && existing && !amountCoversOrder(amountCop, existing.total)) {
    console.warn(`[webhook/bold] SUBPAGO reference="${orderReference}" pagado=${amountCop} total=${existing.total}; se deja pendiente`)
    paymentStatus = 'pending'
  }

  const updatePayload: OrderUpdate = {
    payment_status: paymentStatus,
    updated_at: new Date().toISOString(),
    ...(paymentId ? { payment_id: paymentId } : {}),
    ...(paymentStatus === 'approved' ? { status: 'processing' as const } : {}),
  }

  const { data: updatedOrder, error } = await updateOrderByNumber(orderReference, updatePayload, supabase)

  if (error) {
    console.error('[webhook/bold] Error actualizando orden:', error)
    return NextResponse.json({ ok: true, warning: 'order_not_updated' })
  }

  // Sin fila: la referencia del webhook no corresponde a ninguna orden. Suele
  // pasar con el "Probar webhook" de Bold (payload de ejemplo) o si el pago se
  // creó sin enviar `reference`. Se responde 200 para no forzar reintentos.
  if (!updatedOrder) {
    console.warn(`[webhook/bold] Sin orden para reference="${orderReference}" (evento ${rawStatus}); se ignora`)
    return NextResponse.json({ ok: true, warning: 'order_not_found' })
  }

  // 3) Pago aprobado: confirmación + guía de envío (fallas silenciosas)
  if (paymentStatus === 'approved' && updatedOrder) {
    // Descuento de stock (idempotente) al confirmarse el pago
    await applyStockForOrder(orderReference)

    const ec = await resolveEmailConfig(supabase, tenantId).catch(() => null)
    const emailConfig = ec ? buildEmailConfig(ec.apiKey, ec.fromEmail, ec.storeName, ec.provider, ec.credentials) : null

    if (emailConfig) {
      await deliverStorefrontEmail(supabase, { tenantId, type: 'order.confirmed', to: updatedOrder.customer_email, entity: orderReference, provider: ec?.provider }, () => sendOrderConfirmation(updatedOrder as unknown as Order, emailConfig))
    }

    const shipment = await createShipmentForOrder(orderReference, tenantId)
    if (shipment && emailConfig) {
      const { data: shippedOrder } = await findOrderByNumber(orderReference, supabase, { required: true })
      if (shippedOrder?.tracking_number) {
        const { sendShippingNotification } = await import('@/lib/email')
        await deliverStorefrontEmail(supabase, { tenantId, type: 'order.shipped', to: updatedOrder.customer_email, entity: orderReference, provider: ec?.provider }, () => sendShippingNotification(shippedOrder as unknown as Order, emailConfig))
      }
    }
  }

  return NextResponse.json({ ok: true })
}
