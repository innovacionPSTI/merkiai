import { NextRequest, NextResponse } from 'next/server'
import { createHmac, timingSafeEqual } from 'crypto'
import { createServerClient, resolveEmailConfig, resolveShippingCreds, markWebhookEventProcessed, normalizeShipmentStatus, isSafeShipmentRef, findOrderTenantByShipment, updateOrderStatusByShipment } from '@merkiai/database'
import { getMachineDb } from '@/lib/machine-db'
import { tryResolveTenantByHost } from '@/lib/tenant-context'
import { sendShippingNotification, buildEmailConfig } from '@/lib/email'
import type { Order } from '@merkiai/database'

/**
 * Webhook de Skydropx — sección "Envíos" (eventos de paquetes / tracking).
 *
 * Payload (JSON:API, tipo "packages"):
 *   data.id                               → id del paquete (no lo guardamos)
 *   data.attributes.status                → estado de tracking (delivered, in_transit, …)
 *   data.attributes.tracking_number       → número de rastreo
 *   data.relationships.shipment.data.id   → id del envío  = orders.skydropx_shipment_id
 *   data.relationships.order.data.id      → id de orden Skydropx (solo plataformas)
 *
 * Autenticación (Skydropx → Webhooks, header "Authorization"):
 *   HMAC   (recomendado): "Authorization: HMAC <firma>",
 *          firma = HMAC-SHA512(secreto, raw_body) en hex minúsculas (RFC 6234).
 *   Bearer (alternativa): "Authorization: Bearer <token>" con token estático.
 * Si el tenant tiene secreto o token configurado, se exige y verifica
 * (fail-closed). Sin credencial configurada, se procesa (compatibilidad inicial).
 */

// HU-282: el mapeo "estado del carrier → estado interno" vive en la capa
// compartida `normalizeShipmentStatus` (packages/database), no aquí. Cada carrier
// aporta su mapa; esta ruta solo pasa su slug ('skydropx').
const PROVIDER = 'skydropx'

function safeEq(expected: string, received: string): boolean {
  const a = Buffer.from(expected, 'utf-8')
  const b = Buffer.from(received, 'utf-8')
  if (a.length !== b.length) return false
  try { return timingSafeEqual(a, b) } catch { return false }
}

/** Verifica el header Authorization según el esquema (HMAC o Bearer). */
function authOk(authHeader: string | null, rawBody: string, secret?: string, token?: string): boolean {
  if (!authHeader) return false
  const m = authHeader.match(/^(\w+)\s+(.+)$/)
  if (!m) return false
  const scheme = m[1].toLowerCase()
  const value = m[2].trim()
  if (scheme === 'hmac' && secret) {
    const expected = createHmac('sha512', secret).update(rawBody).digest('hex')
    return safeEq(expected, value.toLowerCase())
  }
  if (scheme === 'bearer' && token) {
    return safeEq(token, value)
  }
  return false
}

export async function POST(req: NextRequest) {
  let rawBody: string
  try { rawBody = await req.text() } catch { return NextResponse.json({ error: 'Invalid body' }, { status: 400 }) }

  let payload: {
    data?: {
      id?: string
      type?: string
      attributes?: { status?: string; tracking_status?: string; tracking_number?: string }
      relationships?: { shipment?: { data?: { id?: string } }; order?: { data?: { id?: string } } }
    }
  }
  try { payload = JSON.parse(rawBody) } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }) }

  const attrs = payload.data?.attributes ?? {}
  const packageId = payload.data?.id ?? ''
  const shipmentId = payload.data?.relationships?.shipment?.data?.id ?? ''
  const trackingNumber = attrs.tracking_number ?? ''
  const rawStatus = attrs.status ?? attrs.tracking_status ?? ''
  const newStatus = normalizeShipmentStatus(PROVIDER, rawStatus)

  if (!newStatus || (!shipmentId && !trackingNumber)) {
    return NextResponse.json({ ok: true, skipped: true })
  }

  // Los ids viajan dentro de un filtro de PostgREST: solo se aceptan caracteres
  // seguros (evita inyectar condiciones antes de autenticar).
  const shipmentRef = { shipmentId, trackingNumber }
  if (!isSafeShipmentRef(shipmentRef)) {
    return NextResponse.json({ ok: true, skipped: true })
  }

  // HU-438 · Tenant del webhook:
  //  1) Por el HOST (la URL que muestra el admin es la del dominio de la tienda):
  //     se busca el pedido con el cliente del tenant (RLS + su base, compartida
  //     o dedicada). Un pedido de otro tenant simplemente no aparece.
  //  2) Compatibilidad: URL global sin tienda → lookup cross-tenant (service-role,
  //     solo `tenant_id`, BD compartida). No cubre tenants dedicados: configurar
  //     el webhook con el dominio de la tienda.
  const byHost = await tryResolveTenantByHost().catch(() => null)
  let tenantId: string | null
  if (byHost) {
    tenantId = await findOrderTenantByShipment(shipmentRef, getMachineDb(byHost.tenantId))
  } else {
    tenantId = await findOrderTenantByShipment(shipmentRef, createServerClient())
    if (tenantId) console.warn('[webhook/skydropx] URL global (sin tienda): configura el webhook con el dominio de la tienda')
  }
  if (!tenantId) return NextResponse.json({ ok: true, warning: 'order_not_found' })
  // HU-227: a partir de aquí todo va acotado por RLS al tenant del pedido.
  const supabase = getMachineDb(tenantId)

  // Autenticación: si la instancia del tenant tiene secreto/token, se exige.
  const creds = await resolveShippingCreds(getMachineDb(tenantId), tenantId).catch(() => null)
  const secret = creds?.webhookSecret
  const token = creds?.webhookToken
  if ((secret || token) && !authOk(req.headers.get('authorization'), rawBody, secret, token)) {
    console.warn('[webhook/skydropx] Autenticación inválida')
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // Idempotencia por id de paquete (unidad granular del evento) + estado.
  const eventId = packageId || shipmentId || trackingNumber
  const { duplicate } = await markWebhookEventProcessed('skydropx', `${eventId}:${newStatus}`)
  if (duplicate) return NextResponse.json({ ok: true, idempotent: true })

  const { data: updatedOrder, error } = await updateOrderStatusByShipment(shipmentRef, newStatus, supabase)
  if (error) {
    console.error('[webhook/skydropx] Error actualizando orden:', error)
    return NextResponse.json({ ok: true, warning: 'order_not_updated' })
  }

  if (newStatus === 'shipped' && updatedOrder?.tracking_number) {
    try {
      const ec = await resolveEmailConfig(getMachineDb(updatedOrder.tenant_id), updatedOrder.tenant_id).catch(() => null)
      if (ec) {
        await sendShippingNotification(
          updatedOrder as unknown as Order & { tracking_number: string; carrier_name: string | null; label_url: string | null },
          buildEmailConfig(ec.apiKey, ec.fromEmail, ec.storeName, ec.provider, ec.credentials),
        )
      }
    } catch (emailErr) {
      console.error('[webhook/skydropx] Error enviando email de tracking:', emailErr)
    }
  }

  return NextResponse.json({ ok: true, status: newStatus })
}
