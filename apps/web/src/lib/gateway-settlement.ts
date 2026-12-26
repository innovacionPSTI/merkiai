/**
 * E6 · HU-108 · Liquidación común de un pago confirmado por la pasarela (PayPal).
 *
 * La usan la ruta de retorno (captura en el servidor) y el webhook. Mismas reglas
 * que las demás pasarelas:
 *   - El estado y el monto llegan de una respuesta AUTENTICADA de la pasarela.
 *   - Idempotente: un pedido ya aprobado no se reprocesa ni se revierte.
 *   - Anti-subpago: si lo pagado no cubre el total, queda pendiente.
 *   - Abonos de cartera (CXC-…) y cuotas de membresía (MEM-/MEMS-…) van a su flujo.
 *   - Al aprobar: descuento de stock (idempotente), confirmación y guía de envío.
 */
import { NextResponse } from 'next/server'
import { resolveEmailConfig, applyStockForOrder, findOrderByNumber, updateOrderByNumber, type PaymentStatus } from '@merkiai/database'
import type { Order, Database } from '@merkiai/database'
import { getMachineDb } from '@/lib/machine-db'
import { amountCoversOrder } from '@/lib/payment-guards'
import { handleReceivableWebhook, isReceivableReference } from '@/lib/receivable-payments'
import { handleMembershipWebhook, isMembershipReference } from '@/lib/membership-payments'
import { sendOrderConfirmation, buildEmailConfig, deliverStorefrontEmail } from '@/lib/email'
import { createShipmentForOrder } from '@/lib/shipping/shipments'

type OrderUpdate = Database['public']['Tables']['orders']['Update']

export interface SettleInput {
  tenantId: string
  provider: string
  orderReference: string
  status: PaymentStatus
  paymentId?: string | null
  amount?: number | null
  site?: string | null
}

export type SettleResult = { ok: true; approved: boolean; idempotent?: boolean; warning?: string }

export async function settleGatewayPayment(input: SettleInput): Promise<SettleResult> {
  const { tenantId, provider, orderReference } = input
  let status = input.status

  if (isReceivableReference(orderReference)) {
    await handleReceivableWebhook({ tenantId, provider, reference: orderReference, approved: status === 'approved', paymentId: input.paymentId ?? undefined, amountCop: input.amount ?? undefined })
    return { ok: true, approved: status === 'approved' }
  }
  if (isMembershipReference(orderReference)) {
    await handleMembershipWebhook({ tenantId, provider, reference: orderReference, approved: status === 'approved', paymentId: input.paymentId, amount: input.amount, site: input.site ?? null })
    return { ok: true, approved: status === 'approved' }
  }

  const db = getMachineDb(tenantId)
  const { data: existing } = await findOrderByNumber(orderReference, db, { columns: 'payment_status, payment_method, total', required: true })
  if (!existing) return { ok: true, approved: false, warning: 'order_not_found' }
  // El pedido debe haberse creado con esta pasarela (no se aprueba un pedido ajeno).
  if ((existing as { payment_method?: string | null }).payment_method !== provider) return { ok: true, approved: false, warning: 'provider_mismatch' }
  if (existing.payment_status === 'approved') return { ok: true, approved: true, idempotent: true }

  if (status === 'approved' && !amountCoversOrder(input.amount, existing.total)) {
    console.warn(`[settle/${provider}] SUBPAGO reference="${orderReference}" pagado=${input.amount} total=${existing.total}; se deja pendiente`)
    status = 'pending'
  }

  const update: OrderUpdate = {
    payment_status: status,
    updated_at: new Date().toISOString(),
    ...(input.paymentId ? { payment_id: input.paymentId } : {}),
    ...(status === 'approved' ? { status: 'processing' as const } : {}),
  }
  const { data: updated, error } = await updateOrderByNumber(orderReference, update, db)
  if (error || !updated) return { ok: true, approved: false, warning: error ? 'order_not_updated' : 'order_not_found' }

  if (status === 'approved') {
    await applyStockForOrder(orderReference)
    const ec = await resolveEmailConfig(db, tenantId).catch(() => null)
    const emailConfig = ec ? buildEmailConfig(ec.apiKey, ec.fromEmail, ec.storeName, ec.provider, ec.credentials) : null
    if (emailConfig) {
      await deliverStorefrontEmail(db, { tenantId, type: 'order.confirmed', to: updated.customer_email, entity: orderReference, provider: ec?.provider }, () => sendOrderConfirmation(updated as unknown as Order, emailConfig))
    }
    const shipment = await createShipmentForOrder(orderReference, tenantId)
    if (shipment && emailConfig) {
      const { data: shipped } = await findOrderByNumber(orderReference, db, { required: true })
      if (shipped?.tracking_number) {
        const { sendShippingNotification } = await import('@/lib/email')
        await deliverStorefrontEmail(db, { tenantId, type: 'order.shipped', to: updated.customer_email, entity: orderReference, provider: ec?.provider }, () => sendShippingNotification(shipped as unknown as Order, emailConfig))
      }
    }
  }
  return { ok: true, approved: status === 'approved' }
}

/** Respuesta JSON estándar del webhook a partir del resultado. */
export const settleResponse = (r: SettleResult) => NextResponse.json({ ok: true, ...(r.idempotent ? { idempotent: true } : {}), ...(r.warning ? { warning: r.warning } : {}) })
