/**
 * E2 · HU-196 · Consumidores de eventos de dominio del panel. Cada uno es
 * idempotente por (evento, consumidor) gracias al registro de entregas; si uno
 * falla, solo él se reintenta.
 */
import { logAudit, type DomainEventConsumer } from '@merkiai/database'
import { getAdminDb } from './admin-db'
import { syncProductIndexNow, embeddingsProvider } from './ai-index'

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

export const ADMIN_CONSUMERS: DomainEventConsumer[] = [orderLifecycleAudit, productSearchIndex]
