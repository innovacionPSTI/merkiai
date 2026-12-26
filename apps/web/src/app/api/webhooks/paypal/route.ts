/**
 * E6 · HU-108 · Webhook de PayPal.
 *
 * Seguridad (fail-closed):
 *   1. La firma se verifica con la API de PayPal (verify-webhook-signature) usando
 *      el `webhook_id` de la tienda y las cabeceras `paypal-transmission-*`; el
 *      certificado debe ser de paypal.com. Sin `webhook_id` → 401.
 *   2. Idempotencia por id de evento; un pedido aprobado no se revierte.
 *   3. CHECKOUT.ORDER.APPROVED (el comprador no volvió a la tienda) → se captura
 *      en el servidor y se liquida con el resultado autenticado de la captura.
 *   4. PAYMENT.CAPTURE.* → se liquida con el monto del evento verificado.
 */
import { NextRequest, NextResponse } from 'next/server'
import { resolveActivePayment, PayPalGateway, markWebhookEventProcessed, PAYPAL_SIGNATURE_HEADERS } from '@merkiai/database'
import { resolveTenant } from '@/lib/tenant-context'
import { getMachineDb } from '@/lib/machine-db'
import { canonicalSiteUrl } from '@/lib/base-url'
import { settleGatewayPayment, settleResponse } from '@/lib/gateway-settlement'

export async function POST(req: NextRequest) {
  let rawBody: string
  try { rawBody = await req.text() } catch { return NextResponse.json({ error: 'Invalid body' }, { status: 400 }) }
  if (rawBody.length > 256 * 1024) return NextResponse.json({ error: 'Payload too large' }, { status: 413 })

  const { tenantId } = await resolveTenant()
  const db = getMachineDb(tenantId)
  const active = await resolveActivePayment(db, tenantId).catch(() => null)
  if (!active || active.provider !== 'paypal' || !active.credentials.client_id || !active.credentials.client_secret || !active.credentials.webhook_id) {
    console.warn('[webhook/paypal] PayPal no es la pasarela activa o le falta el webhook_id')
    return NextResponse.json({ error: 'Gateway not configured' }, { status: 503 })
  }
  const gw = new PayPalGateway({
    clientId: active.credentials.client_id,
    clientSecret: active.credentials.client_secret,
    environment: (active.credentials.environment ?? '').trim().toLowerCase() === 'live' ? 'live' : 'sandbox',
    webhookId: active.credentials.webhook_id,
  })

  const headers = Object.fromEntries(PAYPAL_SIGNATURE_HEADERS.map((h) => [h, req.headers.get(h)]))
  if (!(await gw.verifyWebhookAsync(rawBody, headers))) {
    console.warn('[webhook/paypal] Firma inválida o no verificable')
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }

  const data = gw.extractWebhookData(rawBody)
  if (!data) return NextResponse.json({ ok: true })

  const eventId = (() => { try { return (JSON.parse(rawBody) as { id?: string }).id ?? '' } catch { return '' } })()
  const { duplicate } = await markWebhookEventProcessed('paypal', eventId || `${data.orderReference}:${data.rawStatus}:${data.paymentId ?? ''}`)
  if (duplicate) return NextResponse.json({ ok: true, idempotent: true })

  const site = await canonicalSiteUrl(req)
  if (data.rawStatus === 'APPROVED' && data.paymentId) {
    try {
      const r = await gw.captureOrder(data.paymentId)
      if (!r.orderReference || r.orderReference !== data.orderReference) return NextResponse.json({ ok: true, warning: 'reference_mismatch' })
      return settleResponse(await settleGatewayPayment({ tenantId, provider: 'paypal', orderReference: r.orderReference, status: r.status, paymentId: r.captureId, amount: r.amount, site }))
    } catch (e) {
      // 500 → PayPal reintenta la notificación.
      console.error('[webhook/paypal] captura', (e as Error).message)
      return NextResponse.json({ error: 'capture_failed' }, { status: 500 })
    }
  }
  return settleResponse(await settleGatewayPayment({
    tenantId, provider: 'paypal', orderReference: data.orderReference, status: gw.mapStatus(data.rawStatus), paymentId: data.paymentId, amount: data.amountCop ?? null, site,
  }))
}
