/**
 * E6 · HU-108 · Regreso del comprador desde PayPal (GET ?token=<orden PayPal>&order=<pedido>).
 *
 * Captura el pago EN EL SERVIDOR (idempotente) y liquida el pedido con el monto y
 * la referencia que devuelve PayPal en esa respuesta autenticada. Los parámetros
 * de la URL solo sirven para ubicar la orden: nunca se confía en ellos para el
 * estado ni el monto. Si la referencia de PayPal no coincide con `order`, no se
 * liquida. Limitado por IP. Siempre termina en la página de confirmación.
 */
import { NextRequest, NextResponse } from 'next/server'
import { resolveActivePayment, PayPalGateway, isPayPalId, checkRateLimit } from '@merkiai/database'
import { resolveTenant } from '@/lib/tenant-context'
import { getMachineDb } from '@/lib/machine-db'
import { canonicalSiteUrl } from '@/lib/base-url'
import { settleGatewayPayment } from '@/lib/gateway-settlement'

export const dynamic = 'force-dynamic'

const REF = /^[A-Za-z0-9_-]{1,64}$/

export async function GET(req: NextRequest) {
  const site = await canonicalSiteUrl(req)
  const token = req.nextUrl.searchParams.get('token')
  const orderParam = req.nextUrl.searchParams.get('order')
  const order = orderParam && REF.test(orderParam) ? orderParam : null
  const to = (status: string) => NextResponse.redirect(`${site}/checkout/confirmation${order ? `?order=${encodeURIComponent(order)}&status=${status}` : `?status=${status}`}`, 303)

  if (!isPayPalId(token) || !order) return to('error')
  const { tenantId } = await resolveTenant()
  const db = getMachineDb(tenantId)
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  const rl = await checkRateLimit(db, { tenantId, bucket: 'paypal.return', ident: ip, windowSecs: 60, max: 20, lockSecs: 300 })
  if (!rl.allowed) return to('pending')

  const active = await resolveActivePayment(db, tenantId).catch(() => null)
  if (!active || active.provider !== 'paypal' || !active.credentials.client_id || !active.credentials.client_secret) return to('error')
  const gw = new PayPalGateway({
    clientId: active.credentials.client_id,
    clientSecret: active.credentials.client_secret,
    environment: (active.credentials.environment ?? '').trim().toLowerCase() === 'live' ? 'live' : 'sandbox',
    webhookId: active.credentials.webhook_id,
  })
  try {
    const r = await gw.captureOrder(token)
    // La referencia autenticada de PayPal debe ser la del pedido de la URL.
    if (!r.orderReference || r.orderReference !== order) {
      console.warn(`[paypal/return] referencia no coincide (paypal=${r.orderReference ?? '—'} url=${order}); no se liquida`)
      return to('error')
    }
    const res = await settleGatewayPayment({ tenantId, provider: 'paypal', orderReference: r.orderReference, status: r.status, paymentId: r.captureId, amount: r.amount, site })
    return to(res.approved ? 'success' : r.status === 'rejected' ? 'failed' : 'pending')
  } catch (e) {
    // Sin captura confirmada: el webhook lo resolverá si el pago se completó.
    console.error('[paypal/return]', (e as Error).message)
    return to('pending')
  }
}
