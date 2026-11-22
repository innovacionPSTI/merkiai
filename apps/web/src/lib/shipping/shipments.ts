/**
 * createShipmentForOrder
 *
 * Called after a payment is confirmed (Wompi/MercadoPago webhook).
 * Looks up the order and shipping config, generates a Skydropx label,
 * and saves tracking_number + label_url + skydropx_shipment_id to the order.
 *
 * This function NEVER throws — any failure is logged and returns null
 * so the webhook can still respond 200 and avoid retries.
 */

import { getShippingConfig, resolveShippingCreds, findOrderByNumber, patchOrderByNumber, getShipOriginForOrder } from '@merkiai/database'
import { getMachineDb } from '@/lib/machine-db'
import { SkydropxProvider } from './providers/skydropx'
import { calculateParcel } from './types'
import type { ShippingAddress } from './types'
import type { OrderItem, ShippingAddress as DBShippingAddress } from '@merkiai/database'

interface ShipmentOutcome {
  shipmentId: string
  trackingNumber: string
  labelUrl: string
  carrierName: string
  total: number
}

export async function createShipmentForOrder(
  orderNumber: string,
  tenantId: string,
): Promise<ShipmentOutcome | null> {
  try {
    // HU-227: cliente de máquina acotado por RLS al tenant (antes service-role).
  const supabase = getMachineDb(tenantId)

    // 1. Load the order
    const { data: order, error: orderErr } = await findOrderByNumber(orderNumber, supabase, { tenantId, required: true })

    if (orderErr || !order) {
      console.error('[shipments] Orden no encontrada:', orderNumber)
      return null
    }

    // HU-110 · retiro en tienda: no se genera guía de transportadora.
    if ((order as { fulfillment_method?: string }).fulfillment_method === 'pickup') return null

    // Skip if shipment already exists
    if (order.skydropx_shipment_id) {
      console.info('[shipments] Shipment ya existe para:', orderNumber)
      return null
    }

    // 2. Load shipping config (ajustes/origen) + credenciales del carrier activo.
    const config = await getShippingConfig(supabase, order.tenant_id)

    // HU-280/282: el método activo lo decide shipping_config.provider. Si es
    // 'fixed' (tarifa fija), NO se genera guía aunque exista una instancia de
    // transportadora activa — así el webhook de pago no intenta crear un envío.
    if (config.provider === 'fixed') {
      return null
    }

    // ADR-004: credenciales del carrier desde la instancia activa (fallback legacy).
    const creds = await resolveShippingCreds(supabase, order.tenant_id)
    if (!creds) {
      // Sin carrier activo (tarifa fija / none) — no hay guía que generar.
      return null
    }

    // HU-179: el origen es la sede asignada al pedido (ruteo); lo que la sede no
    // tenga (código postal, teléfono, correo) lo completa la config de envíos.
    const site = await getShipOriginForOrder(supabase, orderNumber).catch(() => null)
    const useSite = !!(site?.street && site.city && site.department)
    const origin_name = config.origin_name
    const origin_street = useSite ? site!.street : config.origin_street
    const origin_neighborhood = useSite ? '' : config.origin_neighborhood
    const origin_city = useSite ? site!.city : config.origin_city
    const origin_department = useSite ? site!.department : config.origin_department
    const origin_postal_code = (useSite && site!.postalCode) || config.origin_postal_code
    const origin_phone = (useSite && site!.phone) || config.origin_phone
    const origin_email = config.origin_email
    const skydropx_client_id = creds.clientId
    const skydropx_client_secret = creds.clientSecret
    const skydropx_base_url = creds.baseUrl ?? null

    if (
      !skydropx_client_id || !skydropx_client_secret ||
      !origin_name || !origin_street || !origin_city ||
      !origin_department || !origin_postal_code || !origin_phone || !origin_email
    ) {
      console.warn('[shipments] Skydropx no configurado completamente, omitiendo creación de guía')
      return null
    }

    // 3. Build destination address from the order
    const shippingAddr = order.shipping_addr as unknown as DBShippingAddress
    const destination: ShippingAddress = {
      name:        order.customer_name,
      street1:     shippingAddr.address,
      postal_code: shippingAddr.postal_code ?? '000000',
      area_level1: shippingAddr.department ?? shippingAddr.city,
      area_level2: shippingAddr.city,
      country_code: 'CO',
      phone:       order.customer_phone ?? origin_phone,
      email:       order.customer_email,
    }

    // 4. Build parcel from order items
    const items = order.items as unknown as OrderItem[]
    const parcel = calculateParcel(
      items.map((i) => ({
        weight: i.variant_label ?? '500g',
        qty: i.qty,
      }))
    )

    // 5. Create the shipment via Skydropx
    const provider = new SkydropxProvider({
      clientId: skydropx_client_id,
      clientSecret: skydropx_client_secret,
      baseUrl: skydropx_base_url ?? 'https://app.skydropx.com',
      origin: {
        name: origin_name,
        street: origin_street,
        neighborhood: origin_neighborhood ?? '',
        city: origin_city,
        department: origin_department,
        postalCode: origin_postal_code,
        phone: origin_phone,
        email: origin_email,
      },
    })

    const result = await provider.createShipment(destination, parcel)

    // 6. Persist the shipment data in the order
    const { error: updateErr } = await patchOrderByNumber(orderNumber, {
        // Columnas genéricas (HU-282) + legacy skydropx_* por compatibilidad.
        shipment_provider:    provider.name,
        shipment_external_id: result.shipmentId,
        skydropx_shipment_id: result.shipmentId,
        tracking_number:      result.trackingNumber,
        label_url:            result.labelUrl,
        carrier_name:         result.carrierName,
        shipping_cost_final:  result.total,
        status:               'processing',
        updated_at:           new Date().toISOString(),
      }, supabase, { tenantId })

    if (updateErr) {
      console.error('[shipments] Error guardando shipment en orden:', updateErr)
    } else {
      console.info('[shipments] Guía creada:', result.trackingNumber, 'para orden:', orderNumber)
    }

    return result
  } catch (err) {
    console.error('[shipments] Error creando shipment para orden', orderNumber, ':', err)
    return null
  }
}
