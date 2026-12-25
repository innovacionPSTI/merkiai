/** E8 · HU-153 · Avisos del pedido por WhatsApp / SMS con la instancia activa de la tienda. */
import type { Db } from '../client'
import { getActiveInstance } from './integration-instances'
import { isConsentWithdrawn } from './customer-consents'
import { messagingProviderFrom, orderMessage, toE164, type OrderMessageKind, type MessagingProvider } from '../providers/messaging'

/** Canal activo de la tienda (para ofrecer la casilla en el checkout). null = sin mensajería. */
export async function getActiveMessagingChannel(db: Db, tenantId: string): Promise<'whatsapp' | 'sms' | null> {
  try {
    const inst = await getActiveInstance(db, tenantId, 'messaging')
    if (!inst?.enabled) return null
    return messagingProviderFrom(inst.provider, inst.credentials as Record<string, string | undefined>)?.channel ?? null
  } catch { return null }
}

export interface OrderForMessage {
  order_number: string; customer_name: string | null; customer_phone: string | null; messaging_opt_in?: boolean | null
  /** HU-527 · si el cliente retiró el canal en su cuenta, no se le escribe. */
  customer_email?: string | null
  tracking_number?: string | null; total?: number | null; currency?: string | null
}

/**
 * Envía el aviso si el comprador lo autorizó y la tienda tiene un canal activo.
 * Devuelve 'sent' | 'skipped' (sin consentimiento, sin teléfono, sin canal). Lanza
 * si el proveedor falla (para que el consumidor reintente).
 */
export async function sendOrderMessage(db: Db, tenantId: string, kind: OrderMessageKind, order: OrderForMessage, o: { storeName: string; callingCode: string; money?: (n: number, currency?: string | null) => string; provider?: MessagingProvider | null }): Promise<'sent' | 'skipped'> {
  if (order.messaging_opt_in !== true) return 'skipped'
  const to = toE164(order.customer_phone, o.callingCode)
  if (!to) return 'skipped'
  let provider = o.provider ?? null
  if (!provider) {
    const inst = await getActiveInstance(db, tenantId, 'messaging').catch(() => null)
    if (!inst?.enabled) return 'skipped'
    provider = messagingProviderFrom(inst.provider, inst.credentials as Record<string, string | undefined>)
  }
  if (!provider) return 'skipped'
  if (await isConsentWithdrawn(db, tenantId, order.customer_email, provider.channel)) return 'skipped'
  const total = order.total != null && o.money ? o.money(Number(order.total), order.currency) : null
  await provider.send(to, orderMessage(kind, { customerName: order.customer_name, orderNumber: order.order_number, storeName: o.storeName, tracking: order.tracking_number ?? null, total }))
  return 'sent'
}
