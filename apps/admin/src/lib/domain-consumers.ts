/**
 * E2 · HU-196 · Consumidores de eventos de dominio del panel. Cada uno es
 * idempotente por (evento, consumidor) gracias al registro de entregas; si uno
 * falla, solo él se reintenta.
 */
import { logAudit, findOrderByNumber, resolveEmailConfig, deliverStorefrontEmail, sendOrderConfirmation, applyStockForOrder, restoreStockForOrder, sendOrderMessage, orderMessageKindFor, getStoreConfig, type DomainEventConsumer, type Order } from '@merkiai/database'
import { getRegion, formatMoney } from '@merkiai/i18n'
import { getAdminDb } from './admin-db'
import { syncProductIndexNow, embeddingsProvider } from './ai-index'
import { getTenantEntitlements, featureAllowed, FEATURES } from './entitlements'

const ORDER_EVENTS: Record<string, string> = {
  'order.paid': 'Pago aprobado', 'order.refunded': 'Pedido reembolsado', 'order.status_changed': 'Cambio de estado',
}

/** Bitácora del ciclo de vida del pedido, venga de donde venga el cambio (web, pasarela, caja, panel). */
export const orderLifecycleAudit: DomainEventConsumer = {
  name: 'audit.order_lifecycle',
  handles: Object.keys(ORDER_EVENTS),
  async handle(ev, ctx) {
    const p = ev.payload as { status?: string; previous_status?: string; payment_status?: string; channel?: string; total?: number }
    const summary = ev.type === 'order.status_changed' ? `${ORDER_EVENTS[ev.type]}: ${p.previous_status ?? '—'} → ${p.status ?? '—'}` : ORDER_EVENTS[ev.type]
    await logAudit(getAdminDb(ctx.tenantId, 'domain-events'), {
      tenantId: ctx.tenantId, actorEmail: null, actorRole: 'system', action: `event.${ev.type}`, entity: 'order', entityId: ev.aggregate_id,
      summary, metadata: { ...p, eventId: ev.id, correlationId: ctx.correlationId },
    })
  },
}

/** Índice de búsqueda semántica al día aunque el producto cambie fuera del panel (importaciones, API, triggers). */
export const productSearchIndex: DomainEventConsumer = {
  name: 'ai.product_index',
  handles: ['product.updated'],
  async handle(ev, ctx) {
    if (!embeddingsProvider()) return
    const id = Number(ev.aggregate_id)
    if (Number.isInteger(id) && id > 0) await syncProductIndexNow(ctx.tenantId, [id])
  },
}

/** Espera antes de actuar como respaldo: la tienda web envía el correo en el momento del pago. */
export const CONFIRMATION_GRACE_MS = 120_000

/**
 * HU-196 F2 · Confirmación del pedido GARANTIZADA: la tienda la envía al aprobar el pago;
 * si ese envío falló o el pago llegó por otra vía (conciliación, panel), el evento
 * `order.paid` la envía. El registro de correos evita duplicados (tipo + pedido).
 */
export const orderConfirmationEmail: DomainEventConsumer = {
  name: 'email.order_confirmed',
  handles: ['order.paid'],
  async handle(ev, ctx) {
    if ((ev.payload as { channel?: string }).channel === 'pos') return // la caja entrega su recibo
    // Deja actuar primero al envío en línea (reintento en 1 min si el evento es muy reciente).
    if (Date.now() - Date.parse(ev.created_at) < CONFIRMATION_GRACE_MS) throw new Error('aplazado: margen para el envío en línea')
    const db = getAdminDb(ctx.tenantId, 'domain-events')
    const { data: order } = await findOrderByNumber(ev.aggregate_id, db)
    const o = order as (Order & { customer_email?: string | null }) | null
    if (!o?.customer_email || o.customer_email.endsWith('.invalid') || o.payment_status !== 'approved') return
    const ec = await resolveEmailConfig(db, ctx.tenantId)
    if (!ec) return
    const config = { apiKey: ec.apiKey, fromEmail: ec.fromEmail, storeName: ec.storeName, emailProvider: ec.provider ?? 'resend', credentials: ec.credentials ?? null }
    const r = await deliverStorefrontEmail(db, { tenantId: ctx.tenantId, type: 'order.confirmed', to: o.customer_email, entity: o.order_number, provider: ec.provider }, () => sendOrderConfirmation(o, config))
    if (r === 'failed') throw new Error('no se pudo enviar la confirmación')
  },
}

/** Medios cuyo inventario se descuenta en el pedido web (los de la caja y las cotizaciones llevan su propio flujo). */
export const GATEWAY_METHODS = new Set(['wompi', 'mercadopago', 'tucompra', 'bold', 'payzen', 'stripe', 'paypal'])

/**
 * HU-196 F3 · Conciliación del inventario por eventos: el webhook o la conciliación
 * de la pasarela descuentan el stock al aprobar el pago; si ese paso falló (o el
 * pago se aprobó por otra vía), `order.paid` lo completa. Una cancelación repone lo
 * descontado. Ambos pasos son idempotentes (reclamo `stock_applied`/`stock_restored`
 * en el dominio de ventas y `op_key` en el libro), así que repetirlos no duplica.
 */
export const orderStockReconciliation: DomainEventConsumer = {
  name: 'inventory.order_stock',
  handles: ['order.paid', 'order.status_changed'],
  async handle(ev, ctx) {
    const p = ev.payload as { channel?: string; status?: string }
    if (p.channel === 'pos') return
    if (ev.type === 'order.status_changed' && p.status !== 'cancelled') return
    const db = getAdminDb(ctx.tenantId, 'domain-events')
    const { data: order } = await findOrderByNumber(ev.aggregate_id, db)
    const o = order as (Order & { payment_method?: string | null }) | null
    if (!o || !GATEWAY_METHODS.has(String(o.payment_method ?? ''))) return
    if (ev.type === 'order.paid') {
      if (o.payment_status === 'approved' && o.status !== 'cancelled') await applyStockForOrder(o.order_number)
    } else {
      await restoreStockForOrder(o.order_number)
    }
  },
}

/**
 * E8 · HU-153 · avisos del pedido por WhatsApp / SMS (pago, envío, entrega) a
 * quien lo autorizó en el checkout. Idempotente por (evento, consumidor): un
 * aviso no se repite; si el proveedor falla, se reintenta.
 */
export const orderMessaging: DomainEventConsumer = {
  name: 'messaging.order_updates',
  handles: ['order.paid', 'order.status_changed'],
  async handle(ev, ctx) {
    const kind = orderMessageKindFor(ev.type, ev.payload as { status?: string; channel?: string })
    if (!kind) return
    // El plan puede apagar los avisos por WhatsApp/SMS (fail-open sin control-plane).
    const { entitlements } = await getTenantEntitlements(ctx.tenantId).catch(() => ({ entitlements: null }))
    if (!featureAllowed(entitlements, FEATURES.MESSAGING)) return
    const db = getAdminDb(ctx.tenantId, 'domain-events')
    const { data } = await findOrderByNumber(ev.aggregate_id, db)
    const o = data as (Order & { messaging_opt_in?: boolean | null; shipping_addr?: { country?: string } | null }) | null
    if (!o) return
    const store = await getStoreConfig(db, ctx.tenantId).catch(() => null)
    const country = (o.shipping_addr as { country?: string } | null)?.country ?? 'CO'
    await sendOrderMessage(db, ctx.tenantId, kind, o, {
      storeName: store?.store_name ?? 'Tienda', callingCode: getRegion(country).callingCode,
      money: (n, currency) => formatMoney(n, { currency: currency ?? undefined }),
    })
  },
}

export const ADMIN_CONSUMERS: DomainEventConsumer[] = [orderLifecycleAudit, productSearchIndex, orderConfirmationEmail, orderStockReconciliation, orderMessaging]
