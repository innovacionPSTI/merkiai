/**
 * HU-195 AC-2 · Contratos de los eventos de dominio (lo que cruza entre dominios).
 *
 * El productor (triggers de e17/127 o `publishDomainEvent`) y los consumidores
 * comparten estos esquemas. El despachador valida el payload antes de entregarlo:
 * un evento que no cumple su contrato no llega a ningún consumidor y queda
 * «dead» con el motivo (reintentar no lo arreglaría).
 */
import { c, type Infer, type Schema } from './contract'

const orderBase = {
  order_id: c.number({ int: true }),
  order_number: c.string({ min: 1 }),
  channel: c.string().nullable().optional(),
  status: c.string().nullable().optional(),
  payment_status: c.string().nullable().optional(),
  total: c.number().nullable().optional(),
}

export const OrderEventPayload = c.object(orderBase)
export const OrderStatusChangedPayload = c.object({ ...orderBase, previous_status: c.string().nullable().optional() })
export const ProductUpdatedPayload = c.object({
  product_id: c.number({ int: true }),
  active: c.boolean().nullable().optional(),
  created: c.boolean().optional(),
})

export type OrderEventPayload = Infer<typeof OrderEventPayload>
export type ProductUpdatedPayload = Infer<typeof ProductUpdatedPayload>

/** Contrato por tipo de evento. Los tipos sin contrato pasan sin validar. */
export const EVENT_CONTRACTS: Record<string, Schema<unknown>> = {
  'order.created': OrderEventPayload,
  'order.paid': OrderEventPayload,
  'order.refunded': OrderEventPayload,
  'order.status_changed': OrderStatusChangedPayload,
  'product.updated': ProductUpdatedPayload,
}

/** Valida el payload de un evento contra su contrato. PURA. */
export function validateEventPayload(type: string, payload: unknown): { ok: boolean; error?: string } {
  const schema = EVENT_CONTRACTS[type]
  if (!schema) return { ok: true }
  const r = schema.safeParse(payload)
  return r.success ? { ok: true } : { ok: false, error: r.error }
}
