import type { PostgrestError } from '@supabase/supabase-js'
import type { Db } from '../client'
import type { Database, Json, Order, OrderItem, ShippingAddress } from '../types'

export interface CreateOrderInput {
  /** HU-467 · moneda fija del pedido, impuesto, tasa usada y mercado. */
  currency?: string
  tax_amount?: number
  fx_rate?: number | null
  market_key?: string | null
  /** Tenant del pedido (E17). Si se omite, la BD usa el tenant por defecto. */
  tenant_id?: string
  customer_id?: string
  customer_name: string
  customer_email: string
  customer_phone?: string
  shipping_addr: ShippingAddress
  items: OrderItem[]
  subtotal: number
  shipping_cost: number
  discount?: number
  total: number
  payment_method?: 'wompi' | 'mercadopago' | 'tucompra' | 'bold' | 'payzen' | 'stripe' | 'paypal' | 'manual'
  skydropx_rate_id?: string | null
  carrier_name?: string | null
  coupon_code?: string | null
  /** HU-499 · desglose del descuento (promociones, cupón, VIP, manual). */
  discount_detail?: Json | null
  /** HU-148 · pago con gift card / saldo a favor. */
  gift_card_code?: string | null
  gift_card_amount?: number
  store_credit_amount?: number
  /** Permite forzar estado pagado (pago total con crédito, sin pasarela). */
  payment_status?: 'pending' | 'approved' | 'rejected' | 'refunded'
  /** E28 · HU-465 · idioma en que se hizo el pedido (correos por idioma). */
  locale?: string | null
  /** HU-110/181 · retiro en tienda y su ubicación (fulfillment). */
  fulfillment_method?: 'shipping' | 'pickup'
  pickup_location_id?: number | null
}

export async function createOrder(input: CreateOrderInput, db: Db): Promise<Order> {
  const supabase = db

  // Número de orden atómico: RPC con secuencia + prefijo configurable
  // (store_config.order_prefix). Evita colisiones del antiguo COUNT(*)+1.
  const { data: generated, error: seqError } = await supabase.rpc('generate_order_number')
  if (seqError || !generated) {
    throw seqError ?? new Error('No se pudo generar el número de orden')
  }
  const orderNumber = generated as unknown as string

  const { data, error } = await supabase
    .from('orders')
    .insert({
      order_number: orderNumber,
      ...input,
      discount: input.discount ?? 0,
      status: 'pending',
      payment_status: input.payment_status ?? 'pending',
    })
    .select()
    .single()

  if (error) throw error
  return data as unknown as Order
}

export async function getOrdersByCustomer(customerId: string, db: Db): Promise<Order[]> {
  const supabase = db
  const { data, error } = await supabase
    .from('orders')
    .select('*')
    .eq('customer_id', customerId)
    .order('created_at', { ascending: false })

  if (error) throw error
  return (data ?? []) as unknown as Order[]
}

/**
 * Obtiene los pedidos de un cliente por su email.
 * Usado desde /account/orders cuando el usuario está autenticado con Stack Auth
 * y sus órdenes históricas se vincularon por email (no por ID de Stack).
 */
export async function getOrdersByCustomerEmail(email: string, db: Db): Promise<Order[]> {
  const supabase = db
  const { data, error } = await supabase
    .from('orders')
    .select('*')
    .eq('customer_email', email.toLowerCase())
    .order('created_at', { ascending: false })

  if (error) throw error
  return (data ?? []) as unknown as Order[]
}

export interface GuestOrderView {
  order_number: string
  status: string
  payment_status: string | null
  created_at: string
  tracking_number: string | null
  carrier_name: string | null
  items: { product_name: string; variant_label: string; qty: number }[]
  total: number
}

/**
 * HU-150 · Consulta de pedido como invitado. Devuelve un subconjunto SEGURO del
 * pedido solo si el número y el email coinciden exactamente (verificación
 * server-side, sin enumeración). No expone dirección, teléfono ni correo.
 * `db` debe poder leer el pedido (service-role/machine-db del plano de tienda).
 */
export async function getOrderForGuest(
  db: Db,
  orderNumber: string,
  email: string,
  tenantId: string,
): Promise<GuestOrderView | null> {
  const num = orderNumber.trim()
  const mail = email.trim().toLowerCase()
  if (!num || !mail) return null
  const { data, error } = await db
    .from('orders')
    .select('order_number, status, payment_status, created_at, tracking_number, carrier_name, items, total')
    .eq('tenant_id', tenantId)
    .eq('order_number', num)
    .eq('customer_email', mail)
    .maybeSingle()
  if (error || !data) return null

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = data as any
  const items = Array.isArray(d.items) ? d.items : []
  return {
    order_number: d.order_number,
    status: d.status,
    payment_status: d.payment_status ?? null,
    created_at: d.created_at,
    tracking_number: d.tracking_number ?? null,
    carrier_name: d.carrier_name ?? null,
    items: items.map((i: { product_name?: string; variant_label?: string; qty?: number }) => ({
      product_name: i.product_name ?? '',
      variant_label: i.variant_label ?? '',
      qty: Number(i.qty) || 0,
    })),
    total: Number(d.total) || 0,
  }
}

export async function getOrderById(id: number, db: Db) {
  const supabase = db
  const { data, error } = await supabase
    .from('orders')
    .select('*')
    .eq('id', id)
    .single()

  if (error) throw error
  return data as unknown as Order
}

export async function updateOrderStatus(
  id: number,
  status: Order['status'],
  extra: Partial<Omit<Order, 'id' | 'created_at'>> = {}, db: Db
) {
  const supabase = db
  const { data, error } = await supabase
    .from('orders')
    .update({ status, updated_at: new Date().toISOString(), ...extra })
    .eq('id', id)
    .select()
    .single()

  if (error) throw error
  return data as unknown as Order
}

// ── HU-439 · pagos/pedidos: lectura y actualización por número de pedido ──────
// Las usan webhooks de pasarelas, conciliaciones y el estado del checkout. El
// cliente `db` ya viene acotado por RLS al tenant; `tenantId` añade el filtro
// explícito donde el llamador lo exigía (defensa en profundidad).

type OrderRow = Database['public']['Tables']['orders']['Row']
type OrderPatch = Database['public']['Tables']['orders']['Update']

export interface OrderByNumberOptions {
  /** Filtro explícito por tenant (además de la RLS). */
  tenantId?: string
  /**
   * `true` = exactamente una fila (`.single()`: sin fila → `error`).
   * `false` (default) = cero o una (`.maybeSingle()`: sin fila → `data` null).
   */
  required?: boolean
}

export interface OrderResult {
  data: OrderRow | null
  error: PostgrestError | null
}

/** Lee un pedido por `order_number` con las columnas pedidas (default `*`). */
export async function findOrderByNumber(
  orderNumber: string,
  db: Db,
  opts: OrderByNumberOptions & { columns?: string } = {},
): Promise<OrderResult> {
  let q = db.from('orders').select(opts.columns ?? '*').eq('order_number', orderNumber)
  if (opts.tenantId) q = q.eq('tenant_id', opts.tenantId)
  const res = opts.required ? await q.single() : await q.maybeSingle()
  return { data: (res.data as unknown as OrderRow | null) ?? null, error: res.error }
}

/** Actualiza un pedido por `order_number` y devuelve la fila resultante. */
export async function updateOrderByNumber(
  orderNumber: string,
  patch: OrderPatch,
  db: Db,
  opts: OrderByNumberOptions = {},
): Promise<OrderResult> {
  let q = db.from('orders').update(patch).eq('order_number', orderNumber)
  if (opts.tenantId) q = q.eq('tenant_id', opts.tenantId)
  const sel = q.select()
  const res = opts.required ? await sel.single() : await sel.maybeSingle()
  return { data: (res.data as unknown as OrderRow | null) ?? null, error: res.error }
}

/** Actualiza un pedido por id (sin devolver la fila). */
export async function patchOrderById(id: number, patch: OrderPatch, db: Db): Promise<{ error: PostgrestError | null }> {
  const { error } = await db.from('orders').update(patch).eq('id', id)
  return { error }
}

/** Actualiza un pedido por `order_number` (sin devolver la fila). */
export async function patchOrderByNumber(
  orderNumber: string,
  patch: OrderPatch,
  db: Db,
  opts: { tenantId?: string } = {},
): Promise<{ error: PostgrestError | null }> {
  let q = db.from('orders').update(patch).eq('order_number', orderNumber)
  if (opts.tenantId) q = q.eq('tenant_id', opts.tenantId)
  const { error } = await q
  return { error }
}

// ── HU-439 · pedidos por guía de envío (webhook de transportadora) ───────────

export interface ShipmentRef { shipmentId?: string | null; trackingNumber?: string | null }

const SAFE_SHIPMENT_ID = /^[A-Za-z0-9_-]{1,100}$/

/** `true` si el id/guía es seguro para el filtro (evita inyectar condiciones). */
export function isSafeShipmentRef(ref: ShipmentRef): boolean {
  if (ref.shipmentId) return SAFE_SHIPMENT_ID.test(String(ref.shipmentId))
  return !ref.trackingNumber || SAFE_SHIPMENT_ID.test(String(ref.trackingNumber))
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function matchShipment(q: any, ref: ShipmentRef) {
  if (!isSafeShipmentRef(ref)) throw new Error('[orders] referencia de envío inválida')
  // Columna genérica con fallback a la legacy para órdenes previas; si no hay id, por guía.
  return ref.shipmentId
    ? q.or(`shipment_external_id.eq.${ref.shipmentId},skydropx_shipment_id.eq.${ref.shipmentId}`)
    : q.eq('tracking_number', ref.trackingNumber)
}

/** Tenant del pedido asociado a un envío (lectura de arranque del webhook). */
export async function findOrderTenantByShipment(ref: ShipmentRef, db: Db): Promise<string | null> {
  const { data } = await matchShipment(db.from('orders').select('tenant_id'), ref).maybeSingle()
  return (data?.tenant_id as string | undefined) ?? null
}

/** Cambia el estado del pedido asociado a un envío y devuelve la fila. */
export async function updateOrderStatusByShipment(ref: ShipmentRef, status: OrderPatch['status'], db: Db): Promise<OrderResult> {
  const res = await matchShipment(db.from('orders').update({ status, updated_at: new Date().toISOString() }), ref).select().single()
  return { data: (res.data as OrderRow | null) ?? null, error: res.error }
}

// ── HU-439 · pedidos en el panel admin ───────────────────────────────────────

/** Lee un pedido por id (default `*`; `required` → `.single()`). */
export async function findOrderById(
  id: number,
  db: Db,
  opts: { columns?: string; required?: boolean } = {},
): Promise<OrderResult> {
  const q = db.from('orders').select(opts.columns ?? '*').eq('id', id)
  const res = opts.required ? await q.single() : await q.maybeSingle()
  return { data: (res.data as unknown as OrderRow | null) ?? null, error: res.error }
}

/** Actualiza un pedido por id y devuelve las columnas pedidas (default `*`). */
export async function updateOrderById(
  id: number,
  patch: OrderPatch,
  db: Db,
  opts: { columns?: string } = {},
): Promise<OrderResult> {
  const res = await db.from('orders').update(patch).eq('id', id).select(opts.columns ?? '*').single()
  return { data: (res.data as unknown as OrderRow | null) ?? null, error: res.error }
}

/** Quita caracteres que alterarían un filtro `or(...)` de PostgREST. */
export function sanitizeSearchTerm(q: string): string {
  return q.replace(/[,()*%\\]/g, ' ').replace(/\s+/g, ' ').trim()
}

export interface AdminOrderListItem {
  id: number; order_number: string; customer_name: string; customer_email: string
  total: number; currency: string | null; status: string; tracking_number: string | null; created_at: string
  /** E25 · canal de venta (`web` | `pos`) y tiquete de la caja. */
  channel?: string | null; pos_ticket?: string | null
}

/** Listado paginado del panel (filtro por estado y búsqueda por número/cliente). */
export async function listAdminOrders(
  db: Db,
  opts: { status?: string; q?: string; offset: number; limit: number; uncovered?: boolean; riskReview?: boolean; channel?: 'web' | 'pos' },
): Promise<{ orders: AdminOrderListItem[]; count: number }> {
  // HU-145 · solo pedidos marcados por riesgo y sin resolver (por revisar o retenidos).
  let riskIds: number[] | null = null
  if (opts.riskReview) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data } = await (db as any).from('order_risk').select('order_id').in('review_status', ['pending', 'hold']).limit(1000)
    riskIds = ((data ?? []) as Array<{ order_id: number }>).map((r) => r.order_id)
    if (!riskIds.length) return { orders: [], count: 0 }
  }
  let query = db
    .from('orders')
    .select('id, order_number, customer_name, customer_email, total, currency, status, tracking_number, created_at, channel, pos_ticket', { count: 'exact' })
    .order('created_at', { ascending: false })
    .range(opts.offset, opts.offset + opts.limit - 1)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  if (opts.status) query = query.eq('status', opts.status as any)
  // HU-179 · pedidos sin sede con stock suficiente (requieren elegir sede).
  if (opts.uncovered) query = query.eq('fulfillment_routing', 'uncovered')
  if (riskIds) query = query.in('id', riskIds)
  // E25 · HU-487 · separar tienda en línea de punto de venta.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  if (opts.channel) query = (query as any).eq('channel', opts.channel)
  const term0 = sanitizeSearchTerm(opts.q ?? '')
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  if (term0 && /^[A-Za-z0-9]{1,6}-\d{1,9}$/.test(term0)) query = (query as any).or(`pos_ticket.eq.${term0.toUpperCase()},order_number.ilike.%${term0}%`)
  const term = /^[A-Za-z0-9]{1,6}-\d{1,9}$/.test(term0) ? '' : term0
  if (term) query = query.or(`order_number.ilike.%${term}%,customer_name.ilike.%${term}%,customer_email.ilike.%${term}%`)
  const { data, count } = await query
  return { orders: (data ?? []) as unknown as AdminOrderListItem[], count: count ?? 0 }
}

/** Pedidos enviados con guía de transportadora (para programar recolección). */
export async function listShippedOrdersWithShipment(db: Db, limit = 100) {
  const { data } = await db
    .from('orders')
    .select('id, order_number, customer_name, skydropx_shipment_id, tracking_number')
    .eq('status', 'shipped')
    .not('skydropx_shipment_id', 'is', null)
    .order('created_at', { ascending: false })
    .limit(limit)
  return data ?? []
}

// ── HU-197 · API del dominio de ventas para otros dominios ───────────────────
// Pagos, inventario y clientes ya no escriben `orders` directamente: llaman a
// estas funciones (el dominio de ventas es el único que escribe sus tablas).

export type OrderPaymentStatus = 'approved' | 'rejected' | 'pending'

/** Cambios del pedido al registrar el resultado de un pago. PURO. */
export function orderPaymentPatch(
  status: OrderPaymentStatus,
  paymentId?: string | null,
  now: string = new Date().toISOString(),
): Database['public']['Tables']['orders']['Update'] {
  return {
    payment_status: status,
    updated_at: now,
    ...(paymentId ? { payment_id: paymentId } : {}),
    ...(status === 'approved' ? { status: 'processing' as const } : {}),
  }
}

/**
 * Registra el resultado de un pago en el pedido (conciliación de pasarelas).
 * Devuelve `true` si el pedido existía y se actualizó.
 */
export async function recordOrderPayment(
  db: Db,
  orderNumber: string,
  result: { status: OrderPaymentStatus; paymentId?: string | null },
): Promise<boolean> {
  const { data, error } = await db
    .from('orders')
    .update(orderPaymentPatch(result.status, result.paymentId))
    .eq('order_number', orderNumber)
    .select('order_number')
    .single()
  return !error && !!data
}

/**
 * Reclamo idempotente del inventario de un pedido: `apply` marca `stock_applied`
 * (solo si aún no estaba) y `restore` marca `stock_restored` (solo si se había
 * aplicado y no se había repuesto). Devuelve las líneas si este llamado ganó el
 * reclamo, o `null` si ya lo hizo otro.
 */
export async function claimOrderStock(
  db: Db,
  orderNumber: string,
  action: 'apply' | 'restore',
): Promise<Array<{ variant_id?: number; qty?: number }> | null> {
  const q = action === 'apply'
    ? db.from('orders').update({ stock_applied: true }).eq('order_number', orderNumber).eq('stock_applied', false)
    : db.from('orders').update({ stock_restored: true }).eq('order_number', orderNumber).eq('stock_applied', true).eq('stock_restored', false)
  const { data } = await q.select('items').maybeSingle()
  if (!data) return null
  return ((data as { items?: unknown }).items ?? []) as Array<{ variant_id?: number; qty?: number }>
}

/** Enlaza al cliente los pedidos de invitado con su correo (best-effort). */
export async function assignGuestOrdersToCustomer(db: Db, tenantId: string, email: string, customerId: string): Promise<void> {
  try {
    await db.from('orders')
      .update({ customer_id: customerId })
      .eq('tenant_id', tenantId)
      .eq('customer_email', email)
      .is('customer_id', null)
  } catch {
    /* no crítico */
  }
}

/** Copia la atribución (UTM) a un pedido ya creado (best-effort; sin la migración 93 no hace nada). */
export async function setOrderAttribution(db: Db, orderNumber: string, utm: Record<string, string>): Promise<void> {
  if (!Object.keys(utm).length) return
  await (db as any).from('orders').update({ utm }).eq('order_number', orderNumber)
}

/** HU-153 · el comprador aceptó avisos del pedido por WhatsApp/SMS. Best-effort (sin la migración 136 no hace nada). */
export async function setOrderMessagingOptIn(db: Db, orderNumber: string): Promise<void> {
  await (db as any).from('orders').update({ messaging_opt_in: true }).eq('order_number', orderNumber).then(() => undefined, () => undefined)
}

/** HU-197 · crea un pedido con la fila completa (la caja arma la fila; ventas la escribe). */
export async function insertOrderRow(db: Db, row: Record<string, unknown>): Promise<{ data: { id: number; order_number: string } | null; error: { message: string; code?: string } | null }> {
  const { data, error } = await (db as any).from('orders').insert(row).select('id, order_number').single()
  return { data: (data as { id: number; order_number: string }) ?? null, error: error ?? null }
}

/** HU-197 · actualiza un pedido de la tienda por id. */
export async function patchTenantOrder(db: Db, tenantId: string, id: number, patch: Record<string, unknown>): Promise<{ error: { message: string } | null }> {
  const { error } = await (db as any).from('orders').update(patch).eq('tenant_id', tenantId).eq('id', id)
  return { error: error ?? null }
}
