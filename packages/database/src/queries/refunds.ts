/**
 * E6 · HU-107b · Reembolsos de pedidos (total o parcial).
 *
 * Tres métodos:
 * - `gateway`: por la API de reembolso de la pasarela, si la implementa
 *   (`PaymentGateway.refund`). Usa la clave del registro como idempotencia.
 * - `store_credit`: abono en saldo a favor (HU-148), en la misma transacción.
 * - `manual`: el comercio devuelve el dinero por fuera y lo confirma en el panel.
 *
 * El registro y el cierre son RPCs atómicas (e17/108) que impiden reembolsar
 * más de lo pagado, sincronizan `orders.refunded_amount` / `payment_status` y
 * encolan la nota crédito si hay factura electrónica emitida (HU-166).
 */
import type { Db } from '../client'
import type { PaymentGateway, RefundResult } from '../providers/payment/types'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any

export type RefundMethod = 'gateway' | 'store_credit' | 'manual'
export type RefundStatus = 'pending' | 'succeeded' | 'failed'

export interface OrderRefund {
  id: number
  order_id: number
  return_id: number | null
  amount: number
  currency: string
  method: RefundMethod
  status: RefundStatus
  provider: string | null
  provider_ref: string | null
  reason: string | null
  note: string | null
  error: string | null
  idempotency_key: string
  created_by: string | null
  created_at: string
  processed_at: string | null
}

export interface RefundableOrder {
  total: number
  payment_status?: string | null
  payment_method?: string | null
  payment_id?: string | null
  customer_id?: string | null
  fx_rate?: number | null
}

/** Disponible para reembolsar (descuenta pendientes y exitosos). PURA. */
export function refundableAmount(order: Pick<RefundableOrder, 'total'>, refunds: Array<Pick<OrderRefund, 'amount' | 'status'>>): number {
  const reserved = refunds.filter((r) => r.status !== 'failed').reduce((n, r) => n + Number(r.amount), 0)
  return Math.max(0, Math.round((Number(order.total) - reserved) * 100) / 100)
}

/** Métodos disponibles para este pedido (en el orden sugerido). PURA. */
export function availableRefundMethods(order: RefundableOrder, gatewaySupportsRefund: boolean): RefundMethod[] {
  const out: RefundMethod[] = []
  if (gatewaySupportsRefund && order.payment_id && order.payment_method && order.payment_method !== 'manual') out.push('gateway')
  if (order.customer_id && !order.fx_rate) out.push('store_credit')
  out.push('manual')
  return out
}

/** Valida la solicitud del panel. PURA. */
export function validateRefundRequest(input: { amount?: unknown; method?: unknown; reason?: unknown }, available: number, methods: RefundMethod[]): { ok: true; amount: number; method: RefundMethod; reason: string } | { ok: false; error: string } {
  const amount = Math.round(Number(input.amount) * 100) / 100
  if (!Number.isFinite(amount) || amount <= 0) return { ok: false, error: 'Indica un monto mayor que 0.' }
  if (amount > available) return { ok: false, error: `El monto supera lo disponible para reembolsar (${available}).` }
  const method = input.method as RefundMethod
  if (!methods.includes(method)) return { ok: false, error: 'Ese método de reembolso no está disponible para este pedido.' }
  const reason = typeof input.reason === 'string' ? input.reason.trim().slice(0, 200) : ''
  if (reason.length < 3) return { ok: false, error: 'Escribe el motivo del reembolso.' }
  return { ok: true, amount, method, reason }
}

export async function listOrderRefunds(db: Db, tenantId: string, orderId: number): Promise<OrderRefund[]> {
  const { data } = await t(db).from('order_refunds').select('*').eq('tenant_id', tenantId).eq('order_id', orderId).order('created_at', { ascending: false })
  return (data ?? []) as OrderRefund[]
}

export async function getOrderRefund(db: Db, tenantId: string, id: number): Promise<OrderRefund | null> {
  const { data } = await t(db).from('order_refunds').select('*').eq('tenant_id', tenantId).eq('id', id).maybeSingle()
  return (data as OrderRefund | null) ?? null
}

export type RegisterRefundResult =
  | { ok: true; id: number; status: RefundStatus; duplicate?: boolean }
  | { ok: false; reason: 'not_found' | 'not_paid' | 'method' | 'no_customer' | 'currency' | 'amount' | 'error'; available?: number }

export async function registerRefund(db: Db, input: {
  tenantId: string; orderId: number; amount: number; method: RefundMethod; idempotencyKey: string
  returnId?: number | null; reason?: string | null; note?: string | null; actor?: string | null
}): Promise<RegisterRefundResult> {
  const { data, error } = await t(db).rpc('register_refund', {
    p_tenant: input.tenantId, p_order: input.orderId, p_amount: input.amount, p_method: input.method,
    p_idempotency_key: input.idempotencyKey, p_return: input.returnId ?? null, p_reason: input.reason ?? null,
    p_note: input.note ?? null, p_actor: input.actor ?? null,
  })
  if (error || !data) return { ok: false, reason: 'error' }
  const d = data as Record<string, unknown>
  if (d.ok === true) return { ok: true, id: Number(d.id), status: d.status as RefundStatus, ...(d.duplicate ? { duplicate: true } : {}) }
  const reason = (['not_found', 'not_paid', 'method', 'no_customer', 'currency', 'amount'] as const).find((x) => x === d.reason) ?? 'error'
  return { ok: false, reason, ...(d.available != null ? { available: Number(d.available) } : {}) }
}

export async function completeRefund(db: Db, input: { tenantId: string; refundId: number; status: 'succeeded' | 'failed'; providerRef?: string | null; error?: string | null; provider?: string | null }): Promise<boolean> {
  const { data, error } = await t(db).rpc('complete_refund', {
    p_tenant: input.tenantId, p_refund: input.refundId, p_status: input.status,
    p_provider_ref: input.providerRef ?? null, p_error: input.error ?? null, p_provider: input.provider ?? null,
  })
  return !error && (data as { ok?: boolean } | null)?.ok === true
}

/**
 * Ejecuta un reembolso `gateway` pendiente contra la pasarela y lo cierra según
 * la respuesta. `pending` (sin respuesta o en proceso) lo deja abierto para
 * reintentar con la misma clave.
 */
export async function executeGatewayRefund(db: Db, tenantId: string, refund: Pick<OrderRefund, 'id' | 'amount' | 'currency' | 'idempotency_key'>, paymentId: string, gateway: PaymentGateway): Promise<RefundResult | { status: 'unsupported' }> {
  if (!gateway.refund) return { status: 'unsupported' }
  const r = await gateway.refund({ paymentId, amount: Number(refund.amount), currency: refund.currency, idempotencyKey: refund.idempotency_key })
  if (r.status === 'succeeded') await completeRefund(db, { tenantId, refundId: refund.id, status: 'succeeded', providerRef: r.providerRef, provider: gateway.name })
  else if (r.status === 'failed') await completeRefund(db, { tenantId, refundId: refund.id, status: 'failed', error: r.message, provider: gateway.name })
  else await t(db).from('order_refunds').update({ provider: gateway.name, provider_ref: r.providerRef || null, error: r.providerRef ? 'En proceso en la pasarela.' : 'Sin respuesta de la pasarela; reintenta.' }).eq('tenant_id', tenantId).eq('id', refund.id)
  return r
}

/** Datos del pedido necesarios para reembolsar. */
export async function getRefundableOrder(db: Db, tenantId: string, orderId: number): Promise<(RefundableOrder & { id: number; order_number: string; currency: string | null; refunded_amount: number }) | null> {
  const { data } = await t(db).from('orders').select('id, order_number, total, currency, payment_status, payment_method, payment_id, customer_id, fx_rate, refunded_amount').eq('tenant_id', tenantId).eq('id', orderId).maybeSingle()
  return (data as never) ?? null
}
