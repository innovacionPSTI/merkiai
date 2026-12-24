/**
 * E25 · ADR-015 · Dominio puro del POS (sin BD ni Node): lo comparten el
 * servidor (sincronización, panel) y la app de la caja (venta sin conexión).
 * Contrato de sincronización v1: `POS_CONTRACT_VERSION`.
 */

import { computePromotions, type Promotion } from '../queries/promotions'

export const POS_CONTRACT_VERSION = 1
/** Versiones de contrato que el servidor acepta (actual y anterior). */
export const POS_SUPPORTED_CONTRACTS = [1]

export type TenderMethod = 'cash' | 'card_terminal' | 'transfer' | 'other' | 'exchange_credit' | 'credit' | 'gift_card' | 'store_credit'
export const TENDER_METHODS: Record<TenderMethod, string> = {
  cash: 'Efectivo',
  card_terminal: 'Tarjeta (datáfono)',
  transfer: 'Transferencia',
  other: 'Otro',
  /** HU-480 · valor de lo devuelto en un cambio (no lo elige el cajero). */
  exchange_credit: 'Crédito por cambio',
  /** HU-457 · parte de la venta que queda en la cartera del cliente. */
  credit: 'A crédito',
  /** HU-485 · canjes en línea (la referencia es la clave del canje). */
  gift_card: 'Tarjeta de regalo',
  store_credit: 'Saldo a favor',
}
/** Medios que no son dinero recibido: no se cuentan en el arqueo. */
export const NON_CASH_TENDERS: TenderMethod[] = ['exchange_credit', 'credit', 'gift_card', 'store_credit']
/** Medios que el cajero puede elegir al cobrar. */
export const CASHIER_TENDERS: TenderMethod[] = ['cash', 'card_terminal', 'transfer', 'other']

/** HU-490 · `seller` = asesor: atiende y se registra en la venta, pero no entra a la caja. */
export type OperatorRole = 'cashier' | 'supervisor' | 'seller'

// ── Réplica que baja a la caja ───────────────────────────────────────────────

export interface PosCatalogItem {
  variantId: number
  productId: number
  name: string
  variantLabel: string
  sku: string | null
  barcode: string | null
  price: number
  stock: number | null
  allowBackorder: boolean
  category: string | null
  image: string | null
  /** HU-481 · atributos de la variante (p. ej. { Talla: '40', Color: 'Negro' }). */
  options?: Record<string, string> | null
  /** HU-499 · categoría (id) para las promociones por categoría. */
  categoryId?: number | null
  /** HU-510 · se vende por peso: el precio es por unidad de peso y la cantidad es el peso. */
  byWeight?: WeightUnit | null
  /** HU-510 · código del producto en las etiquetas de la báscula (PLU). */
  plu?: string | null
  /** HU-511 · pide serial por unidad o lote al venderse. */
  tracking?: TrackingMode | null
}

/** HU-510 · unidad en que se vende un producto a granel. */
export type WeightUnit = 'kg' | 'g' | 'lb'
export const WEIGHT_UNITS: WeightUnit[] = ['kg', 'g', 'lb']

export interface PosOperator { id: number; name: string; role: OperatorRole; pinSalt: string; pinHash: string; pinIterations: number }
export interface PosTable { id: number; label: string; seats: number }
export interface PosCustomer {
  id: string; name: string | null; documentType: string | null; documentNumber: string | null; email: string | null; phone: string | null; storeCredit: number; points: number
  /** HU-457 · cupo de crédito (null = sin cupo definido) y deuda abierta en cartera. */
  creditLimit?: number | null
  debt?: number
}

export interface PosConfig {
  storeName: string
  locationId: number
  locationName: string
  currency: string
  decimals: number
  pricesIncludeTax: boolean
  /** Descuento máximo (%) sin autorización de supervisor. */
  maxDiscountPct: number
  dineIn: boolean
  /** HU-457 · el plan incluye cartera (venta a crédito, abonos y apartados). */
  credit?: boolean
  /** Inactividad (min) que cierra la sesión del cajero. */
  lockAfterMinutes: number
  /** Intentos de PIN antes de bloquear. */
  maxPinAttempts: number
  /** Meses de historial de clientes en la caja (HU-429). */
  customerRetentionMonths: number
  peripherals: PeripheralConfig
  receiptFooter: string
  /** HU-486 · encabezado opcional del recibo (NIT, dirección…) y propinas sugeridas (%). */
  receiptHeader?: string | null
  tipPercents?: number[]
  /** HU-489 · el cierre no muestra el esperado hasta registrar el conteo; y pide supervisor. */
  blindCount?: boolean
  closeRequiresSupervisor?: boolean
  /** HU-522 · no se cobra sin elegir asesor. */
  requireSalesperson?: boolean
  /** HU-525 · color de acento de la tienda (#RRGGBB, el mismo del panel) para la caja. */
  accentColor?: string | null
  /** HU-492 · idioma por defecto de la tienda (la caja puede elegir otro en Ajustes). */
  locale?: string
  /** HU-491 · grupos de modificadores por producto (opciones con ajuste de precio). */
  modifierGroups?: Record<number, PosModifierGroup[]>
  /** HU-499 · promociones activas de la tienda (el motor corre en la caja, sin conexión). */
  promotions?: PosPromotion[]
  /** HU-500 · programa de puntos (null = sin programa activo). */
  loyalty?: PosLoyalty | null
  /** HU-510 · formato de las etiquetas con peso o precio embebido. */
  scaleBarcode?: ScaleBarcodeConfig
  /** HU-505 · QR de pago del comercio. */
  qrPayment?: QrPaymentConfig
}

export type PosPromotion = Promotion
export interface PosLoyalty { spendPerPoint: number; pointValue: number; minRedeemPoints: number }
/** HU-499 · cupón validado en línea (la caja recalcula el monto si cambia el carrito). */
export interface PosCoupon { code: string; type: 'percentage' | 'fixed'; value: number; minOrderAmount: number }
export interface AppliedPosPromotion { promotionId: number; name: string; amount: number }

export interface PosModifierGroup { id: number; name: string; min: number; max: number; required: boolean; options: Array<{ id: number; name: string; priceDelta: number }> }

export interface PeripheralConfig {
  printer?: { adapter: 'browser' | 'agent' | 'none'; width?: 32 | 42 | 48; agentUrl?: string }
  drawer?: { adapter: 'agent' | 'none'; agentUrl?: string }
  scanner?: { adapter: 'keyboard' | 'camera' | 'none' }
  /** HU-510 · báscula por puerto serie (Web Serial) o digitación manual del peso. */
  scale?: { adapter: 'serial' | 'none'; baudRate?: number; command?: string }
  /** HU-506 · datáfono integrado a través del agente local (protocolo en docs/POS-AGENTE-LOCAL.md). */
  terminal?: { adapter: 'agent' | 'none'; agentUrl?: string }
}

// ── Eventos que suben ────────────────────────────────────────────────────────

export interface PosSaleLine {
  variantId: number
  name: string
  variantLabel?: string
  qty: number
  /** Precio unitario cobrado (con impuesto si la tienda incluye impuestos). */
  unitPrice: number
  /** Precio de lista en la réplica al momento de la venta. */
  listPrice: number
  /** HU-491 · `id` = opción de modificador (para descontar su inventario en el servidor). */
  modifiers?: Array<{ id?: number; name: string; priceDelta: number }>
  note?: string
  /** HU-511 · seriales (uno por unidad) o lote (con vencimiento) de lo vendido. */
  trace?: LineTrace | null
}

/** HU-511 · trazabilidad de una línea. */
export interface LineTrace { serials?: string[]; lot?: string | null; expiresOn?: string | null }
export type TrackingMode = 'none' | 'serial' | 'lot'

export interface SaleTender { method: TenderMethod; amount: number; reference?: string }

export interface SalePayload {
  ticket: string
  sessionRef: string
  operatorId: number
  supervisorId?: number | null
  lines: PosSaleLine[]
  /** Descuento global de la venta (monto). */
  discount: number
  tip: number
  tenders: SaleTender[]
  customerId?: string | null
  billing?: Record<string, unknown> | null
  tableLabel?: string | null
  catalogVersion: string
  /** HU-483 · asesor que atendió (si no, el cajero). */
  salespersonId?: number | null
  /** HU-499 · parte de `discount` que viene de promociones y del cupón (el resto es manual). */
  promotions?: AppliedPosPromotion[]
  coupon?: { code: string; amount: number } | null
  /** HU-503 · pedido a otra sede (pasillo infinito): se cobra aquí y se despacha desde `sourceLocationId`. */
  aisle?: AisleOrder | null
}

/** HU-503 · cómo recibe el cliente un producto que sale de otra sede. */
export interface AisleOrder {
  sourceLocationId: number
  method: 'pickup' | 'shipping'
  /** Solo para envío a domicilio. */
  address?: { address: string; city: string; department?: string | null; notes?: string | null } | null
  phone?: string | null
}

/**
 * HU-480 · Cambio: devolución parcial de una venta + venta nueva en un solo
 * evento. `sale` es la venta nueva (sus tenders incluyen `exchange_credit` por
 * el crédito aplicado); `leftover` es el saldo a favor que sobra.
 */
export interface ExchangePayload {
  sale: SalePayload
  /** Venta original: `client_ref` (eventId) o número de tiquete. */
  originalRef?: string | null
  originalTicket?: string | null
  returnLines: Array<{ variantId: number; qty: number }>
  /** Crédito calculado por la caja (el servidor lo recalcula y valida). */
  credit: number
  leftover: number
  leftoverMethod?: 'cash' | 'card_terminal' | 'store_credit' | null
  reason: string
}

export interface ReturnPayload {
  /** `client_ref` de la venta original o número de tiquete. */
  saleRef?: string | null
  ticket?: string | null
  sessionRef: string
  operatorId: number
  supervisorId: number
  amount: number
  method: 'cash' | 'store_credit' | 'card_terminal'
  reason: string
  lines?: Array<{ variantId: number; qty: number }>
}

/** HU-508 · llegada de mercancía a la sede de la caja (lector de códigos). */
export interface StockReceivePayload { operatorId: number; supervisorId: number; reference?: string | null; lines: Array<{ variantId: number; qty: number; trace?: LineTrace | null }> }
/** HU-508 · conteo cíclico en la sede de la caja: cantidades contadas por variante. */
export interface StockCountPayload { operatorId: number; supervisorId: number; note?: string | null; lines: Array<{ variantId: number; counted: number }> }
/** HU-508 · lo que el sistema espera en la sede (null = la variante no lleva inventario por sede). */
export interface PosExpectedStock { variantId: number; expected: number | null }

export const MAX_STOCK_LINES = 300

/** HU-508 · suma los escaneos repetidos de la misma variante (orden de primera lectura). PURA. */
export function mergeScanLines<K extends 'qty' | 'counted'>(lines: Array<{ variantId: number } & Record<K, number>>, key: K): Array<{ variantId: number } & Record<K, number>> {
  const out = new Map<number, number>()
  for (const l of lines) {
    if (!Number.isInteger(l.variantId) || l.variantId <= 0) continue
    const n = Number(l[key])
    if (!Number.isFinite(n) || n < 0) continue
    out.set(l.variantId, (out.get(l.variantId) ?? 0) + n)
  }
  return [...out].map(([variantId, n]) => ({ variantId, [key]: n }) as { variantId: number } & Record<K, number>)
}

/** HU-508 · valida líneas de recepción o conteo. PURA. */
export function validateStockLines(lines: unknown, key: 'qty' | 'counted'): string | null {
  if (!Array.isArray(lines) || !lines.length) return 'no hay productos'
  if (lines.length > MAX_STOCK_LINES) return `máximo ${MAX_STOCK_LINES} productos por registro`
  for (const l of lines as Array<Record<string, unknown>>) {
    if (!Number.isInteger(l?.variantId) || Number(l.variantId) <= 0) return 'producto inválido'
    const n = Number(l[key])
    // HU-510 · hasta 3 decimales (productos por peso).
    if (!Number.isFinite(n) || n < 0 || n > 100000 || Math.abs(Math.round(n * 1000) - n * 1000) > 1e-6) return 'cantidad inválida'
    if (key === 'qty' && n === 0) return 'cantidad inválida'
  }
  return null
}

/**
 * HU-508 · diferencias de un conteo contra lo esperado en la sede. PURA.
 * `skipped` = la variante no lleva inventario por sede (no se ajusta).
 */
export function countAdjustments(lines: Array<{ variantId: number; counted: number }>, expected: PosExpectedStock[]): Array<{ variantId: number; counted: number; expected: number | null; diff: number; skipped: boolean }> {
  const exp = new Map(expected.map((e) => [e.variantId, e.expected]))
  return mergeScanLines(lines, 'counted').map((l) => {
    const e = exp.get(l.variantId) ?? null
    if (e === null) return { variantId: l.variantId, counted: l.counted, expected: null, diff: 0, skipped: true }
    return { variantId: l.variantId, counted: l.counted, expected: e, diff: Math.round((l.counted - e) * 1e6) / 1e6, skipped: false }
  })
}

/** HU-502 · cómo se reembolsa en tienda una compra en línea. `original` = la pasarela con que se pagó. */
export type WebReturnMethod = 'original' | 'store_credit' | 'cash'

/** HU-502 · devolución en tienda de un pedido web: reingresa a la sede de la caja. */
export interface WebReturnPayload {
  orderId: number
  orderNumber: string
  sessionRef: string
  operatorId: number
  supervisorId: number
  amount: number
  method: WebReturnMethod
  reason: string
  lines: Array<{ variantId: number; qty: number }>
}

/** HU-502 · pedido web que la caja puede devolver (sin dirección ni correo). */
export interface PosWebReturnOrder {
  id: number; orderNumber: string; customerName: string; total: number; shipping: number; refunded: number; createdAt: string
  status: string; hasCustomer: boolean; methods: WebReturnMethod[]; blocked: string | null
  lines: Array<{ variantId: number; name: string; qty: number; price: number }>
}

/**
 * HU-502 · métodos de reembolso de un pedido web devuelto en tienda. PURA.
 * - `original`: solo si la pasarela del pedido es la activa y reembolsa por API.
 * - `store_credit`: si hay cliente registrado y el pedido está en la moneda de la tienda.
 * - `cash`: solo si NO hay reembolso por pasarela (pago manual, contra entrega o
 *   pasarela sin API de reembolso): evita pagar dos veces lo que la pasarela devolvería.
 */
export function webReturnMethods(o: { gatewayRefund: boolean; customerId: string | null; fxRate?: number | null }): WebReturnMethod[] {
  const out: WebReturnMethod[] = []
  if (o.gatewayRefund) out.push('original')
  if (o.customerId && !o.fxRate) out.push('store_credit')
  if (!o.gatewayRefund) out.push('cash')
  return out
}

/** HU-502 · por qué un pedido web no se puede devolver en la caja (null = sí se puede). PURA. */
export function webReturnBlocked(o: { channel: string; paymentStatus: string; status: string; total: number; refunded: number }): string | null {
  if (o.channel === 'pos') return 'es una venta de la caja: búscala por tiquete'
  if (o.status === 'cancelled') return 'el pedido está cancelado'
  if (o.paymentStatus === 'refunded') return 'el pedido ya fue reembolsado'
  if (o.paymentStatus !== 'approved') return 'el pedido no tiene el pago aprobado'
  if (!(o.total - o.refunded > 0)) return 'no queda saldo por devolver'
  return null
}

/**
 * HU-502 · valor de las unidades devueltas de un pedido web: lo pagado por ellas
 * prorrateando el descuento, sin el envío (no se devuelve en tienda) y topado a lo
 * que queda por reembolsar. PURA.
 */
export function webReturnCredit(
  order: { lines: Array<{ variantId: number; qty: number; price: number }>; total: number; shipping: number; refunded: number },
  returned: Array<{ variantId: number; qty: number }>,
  decimals = 2,
): number {
  return exchangeCredit({ lines: order.lines, total: order.total, tip: Math.max(0, order.shipping), refunded: order.refunded }, returned, decimals)
}

export interface CashOpenPayload { sessionRef: string; operatorId: number; openingFloat: number }
export interface CashClosePayload { sessionRef: string; operatorId: number; counted: Partial<Record<TenderMethod, number>>; note?: string; supervisorId?: number | null }
export interface CashMovementPayload { sessionRef: string; operatorId: number; supervisorId?: number | null; kind: 'in' | 'out'; amount: number; reason: string }
export interface CustomerCreatePayload { name: string; documentType: string; documentNumber: string; email?: string | null; phone?: string | null; consentAt: string; operatorId: number }
export interface KitchenTicketPayload { tableLabel?: string | null; items: Array<{ name: string; qty: number; modifiers?: string[]; note?: string }>; note?: string | null }
export interface KitchenStatusPayload { ticketRef: string; status: 'preparing' | 'ready' | 'served' }
export interface CustomerLookupPayload { customerId: string; operatorId: number }
export interface DrawerOpenPayload { operatorId: number; supervisorId: number; reason: string }
/** HU-485 · anula un canje de saldo/tarjeta cuya venta no se completó (devuelve el valor). */
export interface ValueVoidPayload { key: string; giftCardId?: number | null; giftAmount: number; customerId?: string | null; creditAmount: number; operatorId: number }
/** HU-457 · medios con que la caja recibe abonos y anticipos. */
export type CashInMethod = 'cash' | 'card_terminal' | 'transfer'
/** HU-457 · abono a la cartera de un cliente recibido en caja. */
export interface ReceivablePaymentPayload { customerId: string; amount: number; method: CashInMethod; reference?: string | null; sessionRef: string; operatorId: number }
/** HU-501 · entrega en caja de un pedido web con retiro en tienda (cobra el saldo si no estaba pagado). */
export interface PickupDeliverPayload { orderId: number; orderNumber: string; sessionRef: string; operatorId: number; collected?: { amount: number; method: CashInMethod; reference?: string | null } | null }
/** HU-501 · pedido web por entregar en la sede (lo que ve la caja; sin dirección ni correo completo). */
export interface PosPickupOrder { id: number; orderNumber: string; customerName: string; phoneTail: string | null; total: number; paid: boolean; status: string; createdAt: string; items: Array<{ name: string; qty: number }> }
/** HU-504 · historial del cliente en la caja (compras recientes de todos los canales). */
export interface PosCustomerHistory { orders: Array<{ orderNumber: string; channel: string; createdAt: string; total: number; items: Array<{ name: string; label: string | null; qty: number }> }>; totalSpent: number; ordersCount: number; lastPurchaseAt: string | null; topItems: Array<{ name: string; qty: number }>; points: number | null; storeCredit: number }

/** HU-504 · resumen del historial (productos más comprados). PURA. */
export function summarizeCustomerOrders(orders: PosCustomerHistory['orders']): Pick<PosCustomerHistory, 'totalSpent' | 'ordersCount' | 'lastPurchaseAt' | 'topItems'> {
  const qty = new Map<string, number>()
  for (const o of orders) for (const it of o.items) qty.set(it.name, (qty.get(it.name) ?? 0) + it.qty)
  return {
    totalSpent: orders.reduce((n, o) => n + o.total, 0), ordersCount: orders.length,
    lastPurchaseAt: orders.map((o) => o.createdAt).sort().pop() ?? null,
    topItems: [...qty].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5).map(([name, n]) => ({ name, qty: n })),
  }
}

/** HU-507 · enlace de WhatsApp con el recibo (número internacional; 10 dígitos → indicativo por defecto). PURA. */
export function whatsappReceiptLink(phone: string, text: string, defaultCountryCode = '57'): string | null {
  const raw = phone.trim()
  let digits = raw.replace(/\D/g, '')
  if (!digits) return null
  if (!raw.startsWith('+') && digits.length === 10 && defaultCountryCode) digits = defaultCountryCode + digits
  if (digits.length < 8 || digits.length > 15) return null
  return `https://wa.me/${digits}?text=${encodeURIComponent(text.slice(0, 3500))}`
}

/** HU-457 · apartado: reserva productos con un anticipo; se entrega al quedar pagado. */
export interface LayawayPayload {
  customerId: string
  lines: Array<{ variantId: number; name: string; qty: number; unitPrice: number }>
  advance: number
  method: CashInMethod
  sessionRef: string
  operatorId: number
  note?: string | null
}

export type PosEventType = 'sale' | 'exchange' | 'receivable_payment' | 'layaway' | 'value_void' | 'return' | 'cash_open' | 'cash_close' | 'cash_movement' | 'customer_create' | 'kitchen_ticket' | 'kitchen_status' | 'customer_lookup' | 'drawer_open' | 'pickup_deliver' | 'web_return' | 'stock_receive' | 'stock_count'

export interface PosEvent<T = unknown> {
  eventId: string
  type: PosEventType
  occurredAt: string
  payload: T
}

export type PosEventResult =
  | { eventId: string; status: 'applied'; data?: Record<string, unknown> }
  | { eventId: string; status: 'duplicate'; data?: Record<string, unknown> }
  | { eventId: string; status: 'rejected'; reason: string }
  /** Falla transitoria del servidor: la caja conserva el evento y lo reintenta. */
  | { eventId: string; status: 'error'; reason: string }

// ── Cálculos ─────────────────────────────────────────────────────────────────

export const roundMoney = (n: number, decimals = 2) => Math.round(n * 10 ** decimals) / 10 ** decimals

export interface SaleTotals { subtotal: number; discount: number; tip: number; total: number; paid: number; change: number; due: number }

/** Totales de una venta. El cambio solo sale del efectivo. PURA. */
export function computeSaleTotals(lines: Array<Pick<PosSaleLine, 'qty' | 'unitPrice' | 'modifiers'>>, discount: number, tip: number, tenders: SaleTender[], decimals = 2): SaleTotals {
  const subtotal = roundMoney(lines.reduce((n, l) => n + l.qty * (l.unitPrice + (l.modifiers ?? []).reduce((m, x) => m + x.priceDelta, 0)), 0), decimals)
  const d = roundMoney(Math.min(Math.max(0, discount), subtotal), decimals)
  const t = roundMoney(Math.max(0, tip), decimals)
  const total = roundMoney(subtotal - d + t, decimals)
  const paid = roundMoney(tenders.reduce((n, x) => n + Math.max(0, x.amount), 0), decimals)
  const nonCash = roundMoney(tenders.filter((x) => x.method !== 'cash').reduce((n, x) => n + Math.max(0, x.amount), 0), decimals)
  const change = paid > total && nonCash <= total ? roundMoney(paid - total, decimals) : 0
  return { subtotal, discount: d, tip: t, total, paid, change, due: roundMoney(Math.max(0, total - paid), decimals) }
}

/** Parte automática del descuento (promociones + cupón). PURA. */
export const benefitsAmount = (sale: Pick<SalePayload, 'promotions' | 'coupon'>) =>
  (sale.promotions ?? []).reduce((n, p) => n + Math.max(0, p.amount), 0) + Math.max(0, sale.coupon?.amount ?? 0)

/**
 * ¿Requiere supervisor? (descuento MANUAL sobre el umbral o precio distinto al de
 * lista). Las promociones y el cupón no cuentan: los configuró la tienda. PURA.
 */
export function saleNeedsSupervisor(sale: Pick<SalePayload, 'lines' | 'discount' | 'promotions' | 'coupon'>, maxDiscountPct: number): string[] {
  const reasons: string[] = []
  const subtotal = sale.lines.reduce((n, l) => n + l.qty * l.unitPrice, 0)
  const manual = Math.max(0, sale.discount - benefitsAmount(sale))
  if (subtotal > 0 && (manual / subtotal) * 100 > maxDiscountPct) reasons.push('discount')
  if (sale.lines.some((l) => l.unitPrice < l.listPrice)) reasons.push('price_override')
  return reasons
}

/** Valida la forma de una venta (servidor y caja). PURA. Devuelve el motivo o null. */
export function validateSalePayload(p: SalePayload, decimals = 2): string | null {
  if (!p || !Array.isArray(p.lines) || !p.lines.length) return 'sin líneas'
  if (p.lines.length > 300) return 'demasiadas líneas'
  for (const l of p.lines) {
    if (!Number.isInteger(l.variantId) || l.variantId <= 0) return 'variante inválida'
    if (!(l.qty > 0) || l.qty > 10_000) return 'cantidad inválida'
    if (!(l.unitPrice >= 0)) return 'precio inválido'
  }
  if (!Array.isArray(p.tenders) || !p.tenders.length) return 'sin medios de pago'
  if (p.tenders.some((t) => !(t.method in TENDER_METHODS) || !(t.amount >= 0))) return 'medio de pago inválido'
  if (!p.ticket || !/^[A-Z0-9]{1,6}-\d{1,9}$/.test(p.ticket)) return 'número de tiquete inválido'
  if (!p.sessionRef) return 'sin sesión de caja'
  const totals = computeSaleTotals(p.lines, p.discount ?? 0, p.tip ?? 0, p.tenders, decimals)
  if (totals.due > 0) return 'pago incompleto'
  return null
}

// ── HU-499 · promociones y cupón ─────────────────────────────────────────────

/** Monto de un cupón sobre el subtotal (misma regla que la tienda en línea). PURA. */
export function posCouponAmount(c: PosCoupon, subtotal: number, decimals = 2): number {
  if (!(subtotal > 0) || subtotal < (c.minOrderAmount ?? 0)) return 0
  const raw = c.type === 'percentage' ? (subtotal * Math.max(0, Math.min(100, c.value))) / 100 : Math.max(0, c.value)
  return roundMoney(Math.min(raw, subtotal), decimals)
}

export interface PosBenefits {
  promotions: AppliedPosPromotion[]
  coupon: { code: string; amount: number } | null
  /** El cupón no alcanza el mínimo con el carrito actual. */
  couponBelowMin: boolean
  total: number
}

/**
 * Promociones vigentes + cupón sobre el carrito de la caja. El motor es el mismo
 * de la tienda en línea (`computePromotions`); el cupón se calcula sobre el
 * subtotal y la suma nunca supera el subtotal. PURA (funciona sin conexión).
 */
export function computePosBenefits(
  lines: Array<Pick<PosSaleLine, 'variantId' | 'qty' | 'unitPrice' | 'modifiers'>>,
  itemOf: (variantId: number) => { productId: number; categoryId?: number | null } | undefined,
  promotions: PosPromotion[],
  coupon: PosCoupon | null,
  decimals = 2,
  now: Date = new Date(),
): PosBenefits {
  const cart = lines.flatMap((l) => {
    const it = itemOf(l.variantId)
    const price = l.unitPrice + (l.modifiers ?? []).reduce((m, x) => m + x.priceDelta, 0)
    return it ? [{ variant_id: l.variantId, product_id: it.productId, category_id: it.categoryId ?? null, qty: l.qty, price }] : []
  })
  const subtotal = roundMoney(lines.reduce((n, l) => n + l.qty * (l.unitPrice + (l.modifiers ?? []).reduce((m, x) => m + x.priceDelta, 0)), 0), decimals)
  const promo = promotions.length ? computePromotions(cart, promotions, now) : { discount: 0, applied: [] }
  const applied = promo.applied.filter((a) => a.amount > 0).map((a) => ({ promotionId: a.promotion_id, name: a.name, amount: roundMoney(a.amount, decimals) }))
  const promoTotal = roundMoney(applied.reduce((n, a) => n + a.amount, 0), decimals)
  const couponRaw = coupon ? posCouponAmount(coupon, subtotal, decimals) : 0
  const couponAmount = roundMoney(Math.min(couponRaw, Math.max(0, subtotal - promoTotal)), decimals)
  return {
    promotions: applied,
    coupon: coupon && couponAmount > 0 ? { code: coupon.code, amount: couponAmount } : null,
    couponBelowMin: !!coupon && subtotal < (coupon.minOrderAmount ?? 0),
    total: roundMoney(promoTotal + couponAmount, decimals),
  }
}

/**
 * Compara lo que aplicó la caja con lo que calcula el servidor. Devuelve los
 * motivos de diferencia (`promo_mismatch`, `coupon_mismatch`). PURA.
 */
export function benefitsMismatch(sent: Pick<SalePayload, 'promotions' | 'coupon'>, server: { promotions: number; coupon: number | null }, tolerance = 1): string[] {
  const out: string[] = []
  const sentPromo = (sent.promotions ?? []).reduce((n, p) => n + p.amount, 0)
  if (Math.abs(sentPromo - server.promotions) > tolerance) out.push('promo_mismatch')
  if (sent.coupon && (server.coupon == null || Math.abs(sent.coupon.amount - server.coupon) > tolerance)) out.push('coupon_mismatch')
  return out
}

// ── HU-500 · puntos ──────────────────────────────────────────────────────────

/** Medios que no generan puntos (ya son saldo de la tienda). */
export const NO_POINTS_TENDERS: TenderMethod[] = ['gift_card', 'store_credit', 'exchange_credit']

/** Base que acumula puntos: lo cobrado sin propina ni lo pagado con saldo de la tienda. PURA. */
export function loyaltyBase(total: number, tip: number, tenders: SaleTender[]): number {
  const fromStore = tenders.filter((t) => NO_POINTS_TENDERS.includes(t.method)).reduce((n, t) => n + Math.max(0, t.amount), 0)
  return Math.max(0, total - Math.max(0, tip) - fromStore)
}

/** Puntos que gana una venta. PURA. */
export const posPointsEarned = (base: number, loyalty: Pick<PosLoyalty, 'spendPerPoint'> | null | undefined) =>
  loyalty && loyalty.spendPerPoint > 0 ? Math.floor(Math.max(0, base) / loyalty.spendPerPoint) : 0

/** Puntos a canjear para cubrir `due` (respeta saldo y mínimo; 0 si no alcanza). PURA. */
export function pointsToCover(due: number, balance: number, loyalty: PosLoyalty): number {
  if (!(due > 0) || !(loyalty.pointValue > 0)) return 0
  const want = Math.min(Math.floor(balance), Math.ceil(due / loyalty.pointValue))
  if (want >= loyalty.minRedeemPoints) return want
  return balance >= loyalty.minRedeemPoints ? loyalty.minRedeemPoints : 0
}

/** Diferencias de precio contra el catálogo del servidor (ADR-015 §2.7). PURA. */
export function priceMismatches(lines: Array<Pick<PosSaleLine, 'variantId' | 'unitPrice' | 'listPrice'>>, serverPrices: Map<number, number>, tolerance = 0.01): number[] {
  return lines.filter((l) => {
    const sp = serverPrices.get(l.variantId)
    if (sp == null) return true
    return Math.abs(l.listPrice - sp) > tolerance || l.unitPrice + tolerance < l.listPrice
  }).map((l) => l.variantId)
}

/** Número de tiquete con el prefijo de la caja. PURA. */
export const ticketNumber = (prefix: string, seq: number) => `${prefix}-${String(seq).padStart(6, '0')}`

/** Consecutivo de un tiquete de la caja (`C01-000123` → 123; otro prefijo o inválido → 0). PURA. */
export function ticketSeqOf(prefix: string, ticket: string | null | undefined): number {
  if (!ticket || !ticket.startsWith(`${prefix}-`)) return 0
  const n = Number(ticket.slice(prefix.length + 1))
  return Number.isInteger(n) && n > 0 ? n : 0
}

/** Siguiente prefijo libre (C01, C02…). PURA. */
export function nextDevicePrefix(existing: string[]): string {
  const used = new Set(existing.map((p) => p.toUpperCase()))
  for (let i = 1; i < 1000; i++) {
    const p = `C${String(i).padStart(2, '0')}`
    if (!used.has(p)) return p
  }
  throw new Error('Sin prefijos disponibles')
}

export interface CashSessionSummary {
  openingFloat: number
  cashSales: number
  changeGiven: number
  cashIn: number
  cashOut: number
  cashRefunds: number
  /** Ventas por medio (para el arqueo de los demás medios). */
  byMethod: Partial<Record<TenderMethod, number>>
}

/** Esperado por medio en el cierre. PURA. */
export function expectedByMethod(s: CashSessionSummary, decimals = 2): Partial<Record<TenderMethod, number>> {
  const cash = roundMoney(s.openingFloat + s.cashSales - s.changeGiven + s.cashIn - s.cashOut - s.cashRefunds, decimals)
  return { ...s.byMethod, cash }
}

/** Diferencia contado − esperado (por medio y total). PURA. */
export function cashDifference(expected: Partial<Record<TenderMethod, number>>, counted: Partial<Record<TenderMethod, number>>, decimals = 2) {
  const methods = new Set([...Object.keys(expected), ...Object.keys(counted)]) as Set<TenderMethod>
  const byMethod: Partial<Record<TenderMethod, number>> = {}
  let total = 0
  for (const m of methods) {
    const d = roundMoney((counted[m] ?? 0) - (expected[m] ?? 0), decimals)
    byMethod[m] = d
    total += d
  }
  return { byMethod, total: roundMoney(total, decimals) }
}

// ── Alertas (HU-426) ─────────────────────────────────────────────────────────

export interface PosAlertInput {
  now: number
  devices: Array<{ id: number; name: string; status: string; lastSeenAt: string | null; pendingEvents: number }>
  openSessions: Array<{ id: number; deviceName: string; openedAt: string }>
  closedSessions: Array<{ id: number; deviceName: string; closedAt: string; difference: number | null }>
  flaggedOrders: Array<{ id: number; ticket: string | null; flags: string[] }>
  thresholds?: { offlineMinutes?: number; sessionHours?: number; differenceTolerance?: number }
  /** HU-494 · bloqueos del emparejamiento por exceso de intentos (recientes). */
  pairingLocks?: Array<{ at: string }>
}

export interface PosAlert { kind: 'offline_queue' | 'session_open' | 'cash_difference' | 'oversold' | 'price_mismatch' | 'revoked_pending' | 'device_awaiting' | 'pairing_locked' | 'benefit_mismatch' | 'no_salesperson'; severity: 'warning' | 'critical'; message: string; ref?: number }

/** Alertas operativas del POS. PURA. */
export function posAlerts(i: PosAlertInput): PosAlert[] {
  const offlineMs = (i.thresholds?.offlineMinutes ?? 120) * 60_000
  const sessionMs = (i.thresholds?.sessionHours ?? 16) * 3600_000
  const tol = i.thresholds?.differenceTolerance ?? 0
  const out: PosAlert[] = []
  for (const d of i.devices) {
    const seen = d.lastSeenAt ? Date.parse(d.lastSeenAt) : 0
    if (d.status === 'revoked' && d.pendingEvents > 0) out.push({ kind: 'revoked_pending', severity: 'critical', message: `${d.name}: revocada con ${d.pendingEvents} eventos sin sincronizar`, ref: d.id })
    else if (d.status === 'active' && d.pendingEvents > 0 && i.now - seen > offlineMs) out.push({ kind: 'offline_queue', severity: 'critical', message: `${d.name}: ${d.pendingEvents} eventos sin sincronizar`, ref: d.id })
    else if (d.status === 'awaiting_approval') out.push({ kind: 'device_awaiting', severity: 'warning', message: `${d.name}: emparejada, pendiente de aprobación`, ref: d.id })
  }
  const lock = (i.pairingLocks ?? []).map((x) => x.at).sort().pop()
  if (lock) out.push({ kind: 'pairing_locked', severity: 'critical', message: `Emparejamiento bloqueado por exceso de intentos fallidos (${lock.slice(0, 16).replace('T', ' ')}). Revisa Auditoría.` })
  for (const s of i.openSessions) if (i.now - Date.parse(s.openedAt) > sessionMs) out.push({ kind: 'session_open', severity: 'warning', message: `${s.deviceName}: caja abierta desde ${s.openedAt.slice(0, 16).replace('T', ' ')}`, ref: s.id })
  for (const s of i.closedSessions) if (s.difference != null && Math.abs(s.difference) > tol) out.push({ kind: 'cash_difference', severity: 'warning', message: `${s.deviceName}: descuadre de ${s.difference} al cerrar`, ref: s.id })
  for (const o of i.flaggedOrders) {
    if (o.flags.includes('oversold')) out.push({ kind: 'oversold', severity: 'warning', message: `Venta ${o.ticket ?? o.id}: sobreventa`, ref: o.id })
    if (o.flags.includes('price_mismatch')) out.push({ kind: 'price_mismatch', severity: 'warning', message: `Venta ${o.ticket ?? o.id}: precio distinto al de lista sin autorización`, ref: o.id })
    if (o.flags.includes('no_salesperson')) out.push({ kind: 'no_salesperson', severity: 'warning', message: `Venta ${o.ticket ?? o.id}: sin asesor (la tienda lo exige); asígnalo en el detalle del arqueo`, ref: o.id })
    if (o.flags.includes('promo_mismatch') || o.flags.includes('coupon_mismatch')) out.push({ kind: 'benefit_mismatch', severity: 'warning', message: `Venta ${o.ticket ?? o.id}: promoción o cupón distinto al vigente en el servidor`, ref: o.id })
  }
  return out
}

// ── Recibo y ESC/POS (HU-425) ────────────────────────────────────────────────

export interface ReceiptInput {
  storeName: string
  locationName: string
  ticket: string
  date: string
  operator: string
  /** HU-522 · asesor que atendió (se imprime si es distinto de quien cobra). */
  salesperson?: string | null
  lines: Array<{ name: string; qty: number; amount: number }>
  totals: SaleTotals
  tenders: SaleTender[]
  footer?: string
  /** HU-486 · encabezado (NIT, dirección…), varias líneas separadas por salto. */
  header?: string | null
  customer?: string | null
  fiscalNote?: string | null
  money: (n: number) => string
  /** HU-492 · traductor de etiquetas del recibo (por defecto, español). */
  t?: (s: string) => string
  /** HU-499 · desglose del descuento (promociones y cupón); el resto se muestra como descuento manual. */
  benefits?: Array<{ label: string; amount: number }>
  /** HU-500 · puntos ganados con la compra. */
  pointsEarned?: number
}

const pad = (left: string, right: string, width: number) => {
  const l = left.slice(0, Math.max(0, width - right.length - 1))
  return l + ' '.repeat(Math.max(1, width - l.length - right.length)) + right
}
const center = (s: string, width: number) => { const t = s.slice(0, width); return ' '.repeat(Math.floor((width - t.length) / 2)) + t }

/** Recibo en líneas de texto de ancho fijo (impresora térmica o vista). PURA. */
export function receiptLines(r: ReceiptInput, width: 32 | 42 | 48 = 42): string[] {
  const hr = '-'.repeat(width)
  const t = r.t ?? ((x: string) => x)
  const out = [center(r.storeName, width), ...(r.header ? r.header.split('\n').filter(Boolean).map((h) => center(h, width)) : []), center(r.locationName, width), hr, pad(`${t('Tiquete')} ${r.ticket}`, r.date, width), `${t('Cajero')}: ${r.operator}`.slice(0, width)]
  if (r.salesperson && r.salesperson !== r.operator) out.push(`${t('Asesor')}: ${r.salesperson}`.slice(0, width))
  if (r.customer) out.push(`${t('Cliente')}: ${r.customer}`.slice(0, width))
  out.push(hr)
  for (const l of r.lines) out.push(pad(`${l.qty} x ${l.name}`, r.money(l.amount), width))
  out.push(hr, pad(t('Subtotal'), r.money(r.totals.subtotal), width))
  const auto = (r.benefits ?? []).filter((b) => b.amount > 0)
  for (const b of auto) out.push(pad(b.label, `-${r.money(b.amount)}`, width))
  const manual = roundMoney(r.totals.discount - auto.reduce((n, b) => n + b.amount, 0), 2)
  if (manual > 0.001) out.push(pad(t('Descuento'), `-${r.money(manual)}`, width))
  if (r.totals.tip) out.push(pad(t('Propina'), r.money(r.totals.tip), width))
  out.push(pad(t('TOTAL'), r.money(r.totals.total), width))
  for (const x of r.tenders) out.push(pad(t(TENDER_METHODS[x.method] ?? x.method), r.money(x.amount), width))
  if (r.totals.change) out.push(pad(t('Cambio'), r.money(r.totals.change), width))
  if (r.pointsEarned) out.push(pad(t('Puntos ganados'), String(r.pointsEarned), width))
  if (r.fiscalNote) out.push(hr, ...wrap(r.fiscalNote, width))
  if (r.footer) out.push(hr, ...wrap(r.footer, width))
  return out
}

function wrap(text: string, width: number): string[] {
  const words = text.split(/\s+/)
  const lines: string[] = []
  let cur = ''
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > width) { if (cur) lines.push(cur); cur = w.slice(0, width) } else cur = (cur + ' ' + w).trim()
  }
  if (cur) lines.push(cur)
  return lines
}

/** Bytes ESC/POS: texto + avance + corte (+ apertura del cajón opcional). PURA. */
export function escposReceipt(lines: string[], opts: { openDrawer?: boolean; cut?: boolean } = {}): Uint8Array {
  const bytes: number[] = [0x1b, 0x40] // inicializar
  const ascii = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\x20-\x7e]/g, '?')
  for (const l of lines) { for (const c of ascii(l)) bytes.push(c.charCodeAt(0)); bytes.push(0x0a) }
  bytes.push(0x1b, 0x64, 0x04) // avanzar 4 líneas
  if (opts.cut !== false) bytes.push(0x1d, 0x56, 0x42, 0x00) // corte parcial
  if (opts.openDrawer) bytes.push(...ESCPOS_OPEN_DRAWER)
  return Uint8Array.from(bytes)
}

/** Pulso para el cajón conectado a la impresora (pin 2). */
export const ESCPOS_OPEN_DRAWER = [0x1b, 0x70, 0x00, 0x19, 0xfa]

/**
 * Detecta una lectura de escáner que funciona como teclado: muchos caracteres
 * muy seguidos terminados en Enter. PURA.
 */
export function isScannerBurst(keystrokes: Array<{ key: string; t: number }>, maxGapMs = 35, minLength = 6): string | null {
  if (keystrokes.length < minLength + 1) return null
  const last = keystrokes[keystrokes.length - 1]
  if (last.key !== 'Enter') return null
  const chars = keystrokes.slice(0, -1)
  for (let i = 1; i < chars.length; i++) if (chars[i].t - chars[i - 1].t > maxGapMs) return null
  const code = chars.map((k) => k.key).join('')
  return /^[A-Za-z0-9\-_.]+$/.test(code) && code.length >= minLength ? code : null
}

/** Búsqueda en el catálogo de la caja (código exacto o texto). PURA. */
export function searchCatalog(items: PosCatalogItem[], query: string, limit = 40): PosCatalogItem[] {
  const q = query.trim().toLowerCase()
  if (!q) return items.slice(0, limit)
  const exact = items.filter((i) => i.barcode?.toLowerCase() === q || i.sku?.toLowerCase() === q)
  if (exact.length) return exact
  const terms = q.normalize('NFD').replace(/[̀-ͯ]/g, '').split(/\s+/)
  const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  return items.filter((i) => { const h = norm(`${i.name} ${i.variantLabel} ${i.sku ?? ''} ${i.category ?? ''}`); return terms.every((t) => h.includes(t)) }).slice(0, limit)
}

/** Divide una cuenta en N partes iguales (la última absorbe el redondeo). PURA. */
export function splitEvenly(total: number, parts: number, decimals = 2): number[] {
  const n = Math.max(1, Math.floor(parts))
  const each = roundMoney(Math.floor((total / n) * 10 ** decimals) / 10 ** decimals, decimals)
  return Array.from({ length: n }, (_, i) => (i === n - 1 ? roundMoney(total - each * (n - 1), decimals) : each))
}

// ── Retail (HU-480…484) ──────────────────────────────────────────────────────

/**
 * Crédito de unidades devueltas: valor pagado prorrateando el descuento global
 * de la venta (factor = total sin propina / suma de líneas, nunca > 1), topado
 * a lo que queda por devolver. PURA.
 */
export function exchangeCredit(
  sale: { lines: Array<{ variantId: number; qty: number; price: number }>; total: number; tip?: number; refunded?: number },
  returned: Array<{ variantId: number; qty: number }>,
  decimals = 2,
): number {
  const linesSum = sale.lines.reduce((n, l) => n + l.qty * l.price, 0)
  if (!(linesSum > 0)) return 0
  const factor = Math.min(1, Math.max(0, (sale.total - (sale.tip ?? 0)) / linesSum))
  const left = new Map<number, number>()
  for (const r of returned) left.set(r.variantId, (left.get(r.variantId) ?? 0) + Math.max(0, r.qty))
  let value = 0
  for (const l of sale.lines) {
    const q = Math.min(l.qty, left.get(l.variantId) ?? 0)
    if (q <= 0) continue
    value += q * l.price
    left.set(l.variantId, (left.get(l.variantId) ?? 0) - q)
  }
  const available = Math.max(0, sale.total - (sale.refunded ?? 0))
  return roundMoney(Math.min(value * factor, available), decimals)
}

/** Liquidación de un cambio: crédito aplicado, diferencia a cobrar y saldo a favor. PURA. */
export function exchangeSettlement(credit: number, newTotal: number, decimals = 2) {
  const applied = roundMoney(Math.min(Math.max(0, credit), Math.max(0, newTotal)), decimals)
  return { applied, due: roundMoney(Math.max(0, newTotal - applied), decimals), leftover: roundMoney(Math.max(0, credit - applied), decimals) }
}

export interface VariantMatrix {
  /** Atributo de filas y de columnas (columnas null si hay un solo atributo). */
  rowKey: string | null
  colKey: string | null
  rows: string[]
  cols: string[]
  /** Celda → variante (clave `${fila}||${columna}`). */
  cell: Map<string, PosCatalogItem>
}

/**
 * HU-481 · Matriz de variantes de un producto por sus atributos. Usa los dos
 * atributos con más valores distintos (filas = el de más valores); con uno solo,
 * una fila. Sin atributos, cada variante es una fila con su etiqueta. PURA.
 */
export function variantMatrix(variants: PosCatalogItem[]): VariantMatrix {
  const keys = new Map<string, string[]>()
  for (const v of variants) for (const [k, val] of Object.entries(v.options ?? {})) {
    if (!val) continue
    const list = keys.get(k) ?? []
    if (!list.includes(val)) list.push(val)
    keys.set(k, list)
  }
  const ranked = [...keys.entries()].filter(([, vals]) => vals.length > 1 || keys.size === 1).sort((a, b) => b[1].length - a[1].length)
  const cell = new Map<string, PosCatalogItem>()
  if (!ranked.length) {
    const rows = variants.map((v) => v.variantLabel || v.name)
    variants.forEach((v, i) => cell.set(`${rows[i]}||`, v))
    return { rowKey: null, colKey: null, rows, cols: [''], cell }
  }
  const [rowKey, rowVals] = ranked[0]
  const col = ranked[1] ?? null
  const sortVals = (vals: string[]) => [...vals].sort((a, b) => { const na = Number(a.replace(',', '.')), nb = Number(b.replace(',', '.')); return Number.isFinite(na) && Number.isFinite(nb) ? na - nb : 0 })
  const rows = sortVals(rowVals)
  const cols = col ? col[1] : ['']
  for (const v of variants) {
    const r = v.options?.[rowKey]
    if (!r) continue
    const c = col ? v.options?.[col[0]] ?? '' : ''
    cell.set(`${r}||${c}`, v)
  }
  return { rowKey, colKey: col ? col[0] : null, rows, cols, cell }
}

/** Agrupa resultados de catálogo por producto conservando el orden. PURA. */
export function groupByProduct(items: PosCatalogItem[]): Array<{ productId: number; name: string; variants: PosCatalogItem[] }> {
  const out = new Map<number, { productId: number; name: string; variants: PosCatalogItem[] }>()
  for (const i of items) {
    const g = out.get(i.productId) ?? { productId: i.productId, name: i.name, variants: [] }
    g.variants.push(i)
    out.set(i.productId, g)
  }
  return [...out.values()]
}

/** HU-484 · Recibo de regalo: productos y cantidades, sin precios ni pagos. PURA. */
export function giftReceiptLines(r: { storeName: string; locationName: string; ticket: string; date: string; lines: Array<{ name: string; qty: number }>; footer?: string; t?: (s: string) => string }, width: 32 | 42 | 48 = 42): string[] {
  const t = r.t ?? ((x: string) => x)
  const hr = '-'.repeat(width)
  const c = (s: string) => { const t = s.slice(0, width); return ' '.repeat(Math.floor((width - t.length) / 2)) + t }
  return [
    c(r.storeName), c(r.locationName), hr, c(t('RECIBO DE REGALO')), `${t('Tiquete')} ${r.ticket}`.slice(0, width), r.date.slice(0, width), hr,
    ...r.lines.map((l) => `${l.qty} x ${l.name}`.slice(0, width)), hr,
    ...wrap(t('Presenta este recibo para cambiar el producto. Sujeto a la política de cambios de la tienda.'), width),
    ...(r.footer ? [hr, ...wrap(r.footer, width)] : []),
  ]
}

// ── Cartera en la caja (HU-457) ──────────────────────────────────────────────

/** ¿La nueva deuda cabe en el cupo? Sin cupo definido no se limita. PURA. */
export function creditCheck(debt: number, amount: number, limit: number | null | undefined): { ok: boolean; available: number | null } {
  if (limit == null) return { ok: true, available: null }
  const available = Math.max(0, limit - Math.max(0, debt))
  return { ok: amount <= available, available }
}

// ── Configuración de la caja (HU-486) ────────────────────────────────────────

export interface PosSettings {
  maxDiscountPct: number
  lockAfterMinutes: number
  maxPinAttempts: number
  customerRetentionMonths: number
  receiptHeader: string | null
  receiptFooter: string
  tipPercents: number[]
  alertOfflineMinutes: number
  alertSessionHours: number
  blindCount: boolean
  closeRequiresSupervisor: boolean
  /** HU-494 · las cajas recién emparejadas esperan aprobación en el panel. */
  approveNewDevices: boolean
  /** HU-510 · etiquetas de báscula (EAN-13 con peso o precio embebido). */
  scaleBarcode: ScaleBarcodeConfig
  /** HU-505 · cobro con QR. */
  qrPayment: QrPaymentConfig
  /** HU-522 · cada venta debe tener un asesor elegido explícitamente. */
  requireSalesperson: boolean
  /** HU-526 · resumen de metas por correo (lunes y cierre de mes) a asesores y supervisores de sede. */
  goalsDigest: boolean
}

/** HU-505 · QR con el que el comercio recibe pagos (Bre-B, Nequi, Daviplata, enlace de pago…). */
export interface QrPaymentConfig { enabled: boolean; label: string; payload: string; instructions: string }
export const DEFAULT_QR_PAYMENT: QrPaymentConfig = { enabled: false, label: 'Bre-B', payload: '', instructions: '' }

/** Normaliza la configuración del QR (sin caracteres de control; se apaga si no hay contenido). PURA. */
export function normalizeQrPayment(input: Partial<QrPaymentConfig> | null | undefined): QrPaymentConfig {
  const i = input ?? {}
  const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, max) : '')
  const payload = clean(i.payload, 600)
  return { enabled: i.enabled === true && payload.length > 0, label: clean(i.label, 40) || DEFAULT_QR_PAYMENT.label, payload, instructions: clean(i.instructions, 200) }
}

/** Referencia del pago por QR para el arqueo y la conciliación. PURA. */
export function qrTenderReference(label: string, ref: string): string | null {
  const r = ref.replace(/[^\p{L}\p{N}-]/gu, '').slice(0, 40)
  return r.length >= 4 ? `QR ${label}`.slice(0, 18) + ` · ${r}` : null
}

/**
 * HU-510 · EAN-13 de báscula: `prefijo` + PLU + valor + dígito de control.
 * El valor es el peso (con `weightDecimals` decimales, en la unidad del
 * producto) o el precio de la etiqueta (en unidades de la moneda).
 */
export interface ScaleBarcodeConfig { enabled: boolean; prefix: string; pluDigits: number; value: 'weight' | 'price'; weightDecimals: number }
export const DEFAULT_SCALE_BARCODE: ScaleBarcodeConfig = { enabled: false, prefix: '20', pluDigits: 5, value: 'weight', weightDecimals: 3 }

export const DEFAULT_POS_SETTINGS: PosSettings = {
  maxDiscountPct: 10, lockAfterMinutes: 5, maxPinAttempts: 5, customerRetentionMonths: 12,
  receiptHeader: null, receiptFooter: 'Gracias por tu compra', tipPercents: [0, 5, 10], alertOfflineMinutes: 120, alertSessionHours: 16, blindCount: false, closeRequiresSupervisor: false, approveNewDevices: false,
  scaleBarcode: DEFAULT_SCALE_BARCODE,
  qrPayment: DEFAULT_QR_PAYMENT,
  requireSalesperson: false,
  goalsDigest: false,
}

/** Normaliza y acota la configuración (valores fuera de rango → límite). PURA. */
export function normalizePosSettings(input: Partial<PosSettings> | null | undefined): PosSettings {
  const d = DEFAULT_POS_SETTINGS
  const i = input ?? {}
  const int = (v: unknown, def: number, min: number, max: number) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def }
  const txt = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '')
  const tips = Array.isArray(i.tipPercents) ? [...new Set(i.tipPercents.map((x) => Math.round(Number(x))).filter((x) => Number.isFinite(x) && x >= 0 && x <= 50))].sort((a, b) => a - b).slice(0, 5) : d.tipPercents
  const pct = Number(i.maxDiscountPct)
  return {
    maxDiscountPct: Number.isFinite(pct) ? Math.min(100, Math.max(0, Math.round(pct * 100) / 100)) : d.maxDiscountPct,
    lockAfterMinutes: int(i.lockAfterMinutes, d.lockAfterMinutes, 1, 240),
    maxPinAttempts: int(i.maxPinAttempts, d.maxPinAttempts, 3, 20),
    customerRetentionMonths: int(i.customerRetentionMonths, d.customerRetentionMonths, 1, 60),
    receiptHeader: (typeof i.receiptHeader === 'string' ? i.receiptHeader.replace(/[\u0000-\u0009\u000b-\u001f]/g, ' ').split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 4).join('\n').slice(0, 200) : '') || null,
    receiptFooter: txt(i.receiptFooter, 300) || d.receiptFooter,
    tipPercents: tips.length ? tips : d.tipPercents,
    alertOfflineMinutes: int(i.alertOfflineMinutes, d.alertOfflineMinutes, 10, 2880),
    alertSessionHours: int(i.alertSessionHours, d.alertSessionHours, 1, 72),
    blindCount: typeof i.blindCount === 'boolean' ? i.blindCount : d.blindCount,
    closeRequiresSupervisor: typeof i.closeRequiresSupervisor === 'boolean' ? i.closeRequiresSupervisor : d.closeRequiresSupervisor,
    approveNewDevices: typeof i.approveNewDevices === 'boolean' ? i.approveNewDevices : d.approveNewDevices,
    scaleBarcode: normalizeScaleBarcode(i.scaleBarcode),
    qrPayment: normalizeQrPayment(i.qrPayment),
    requireSalesperson: i.requireSalesperson === true,
    goalsDigest: i.goalsDigest === true,
  }
}

/** HU-510 · normaliza el formato de etiquetas de báscula (deja al menos 4 dígitos para el valor). PURA. */
export function normalizeScaleBarcode(input: Partial<ScaleBarcodeConfig> | null | undefined): ScaleBarcodeConfig {
  const d = DEFAULT_SCALE_BARCODE
  const i = input ?? {}
  const prefix = typeof i.prefix === 'string' && /^2[0-9]?$/.test(i.prefix) ? i.prefix : d.prefix
  const n = Math.round(Number(i.pluDigits))
  const pluDigits = Number.isFinite(n) ? Math.min(12 - prefix.length - 4, Math.max(4, n)) : Math.min(d.pluDigits, 12 - prefix.length - 4)
  const w = Math.round(Number(i.weightDecimals))
  return {
    enabled: i.enabled === true, prefix, pluDigits,
    value: i.value === 'price' ? 'price' : 'weight',
    weightDecimals: Number.isFinite(w) ? Math.min(3, Math.max(0, w)) : d.weightDecimals,
  }
}

/** HU-510 · dígito de control EAN-13 de los 12 primeros dígitos. PURA. */
export function ean13CheckDigit(first12: string): number {
  let sum = 0
  for (let i = 0; i < 12; i++) sum += Number(first12[i]) * (i % 2 === 0 ? 1 : 3)
  return (10 - (sum % 10)) % 10
}

/**
 * HU-510 · lee una etiqueta de báscula. Devuelve el PLU y el peso o el precio
 * embebidos, o null si el código no es una etiqueta válida de ese formato. PURA.
 */
export function parseScaleBarcode(code: string, cfg: ScaleBarcodeConfig): { plu: string; weight?: number; price?: number } | null {
  if (!cfg.enabled) return null
  const c = code.trim()
  if (!/^\d{13}$/.test(c) || !c.startsWith(cfg.prefix)) return null
  if (ean13CheckDigit(c.slice(0, 12)) !== Number(c[12])) return null
  const plu = c.slice(cfg.prefix.length, cfg.prefix.length + cfg.pluDigits)
  const raw = Number(c.slice(cfg.prefix.length + cfg.pluDigits, 12))
  if (!(raw > 0)) return null
  return cfg.value === 'price' ? { plu, price: raw } : { plu, weight: raw / 10 ** cfg.weightDecimals }
}

/** HU-510 · normaliza un PLU para compararlo (sin ceros a la izquierda). PURA. */
export const normalizePlu = (plu: string | null | undefined): string | null => {
  const d = (plu ?? '').trim()
  if (!/^\d{1,6}$/.test(d)) return null
  return String(Number(d))
}

/** HU-510 · cantidad para una línea por peso: 3 decimales, entre 0,001 y 10.000. PURA. */
export function weightQty(weight: number): number | null {
  const q = Math.round(Number(weight) * 1000) / 1000
  return Number.isFinite(q) && q >= 0.001 && q <= 10_000 ? q : null
}

/** HU-510 · cantidad a partir del precio de una etiqueta (precio / precio por unidad de peso). PURA. */
export function weightFromLabelPrice(price: number, unitPrice: number): number | null {
  if (!(unitPrice > 0)) return null
  return weightQty(price / unitPrice)
}

/**
 * HU-510 · interpreta la lectura de una báscula (p. ej. «ST,GS,+  0.350kg»,
 * «0,35 kg», «350 g», «1.20 lb») y la lleva a la unidad del producto. PURA.
 */
export function parseScaleReading(text: string, unit: WeightUnit): number | null {
  const m = /([-+]?\d+(?:[.,]\d+)?)\s*(kg|g|lb)?/i.exec(text.replace(/\s+/g, ' '))
  if (!m) return null
  const n = Number(m[1].replace(',', '.'))
  if (!(n > 0)) return null
  const from = (m[2]?.toLowerCase() as WeightUnit | undefined) ?? unit
  const kg = from === 'kg' ? n : from === 'g' ? n / 1000 : n * 0.45359237
  const out = unit === 'kg' ? kg : unit === 'g' ? kg * 1000 : kg / 0.45359237
  return weightQty(out)
}

/** HU-510 · texto de la cantidad (peso con su unidad o unidades). PURA. */
export function qtyLabel(qty: number, unit?: WeightUnit | null): string {
  if (!unit) return String(qty)
  return `${Number(qty.toFixed(unit === 'g' ? 0 : 3))} ${unit}`
}

// ── Reportes del POS (HU-487) ────────────────────────────────────────────────

export interface PosReportRow { date: string; method: TenderMethod; amount: number; tickets: number }

/**
 * Ventas por día y medio de pago (el cambio entregado se descuenta del efectivo).
 * Entrada: medios de pago con la fecha de su venta. PURA.
 */
export function posSalesByDayAndMethod(tenders: Array<{ createdAt: string; method: TenderMethod; amount: number; change: number; orderId: number }>, decimals = 2): PosReportRow[] {
  const map = new Map<string, { amount: number; orders: Set<number> }>()
  for (const t of tenders) {
    const key = `${t.createdAt.slice(0, 10)}|${t.method}`
    const e = map.get(key) ?? { amount: 0, orders: new Set<number>() }
    e.amount += Number(t.amount) - (t.method === 'cash' ? Number(t.change) || 0 : 0)
    e.orders.add(t.orderId)
    map.set(key, e)
  }
  return [...map].map(([k, e]) => { const [date, method] = k.split('|'); return { date, method: method as TenderMethod, amount: roundMoney(e.amount, decimals), tickets: e.orders.size } })
    .sort((a, b) => a.date.localeCompare(b.date) || a.method.localeCompare(b.method))
}

// ── Modificadores en la caja (HU-491) ────────────────────────────────────────

/**
 * Valida la selección de opciones contra los grupos del producto y devuelve los
 * modificadores de la línea (en el orden de los grupos). PURA.
 */
export function applyModifierSelection(groups: PosModifierGroup[], selected: number[]): { error: string | null; modifiers: Array<{ id: number; name: string; priceDelta: number }> } {
  const set = new Set(selected)
  const modifiers: Array<{ id: number; name: string; priceDelta: number }> = []
  for (const g of groups) {
    const picked = g.options.filter((o) => set.has(o.id))
    if (g.required && picked.length < 1) return { error: `Elige una opción de «${g.name}»`, modifiers: [] }
    if (picked.length < g.min) return { error: `«${g.name}» requiere al menos ${g.min}`, modifiers: [] }
    if (g.max > 0 && picked.length > g.max) return { error: `«${g.name}» permite máximo ${g.max}`, modifiers: [] }
    modifiers.push(...picked.map((o) => ({ id: o.id, name: o.name, priceDelta: o.priceDelta })))
  }
  return { error: null, modifiers }
}

/** Clave para agrupar líneas iguales (misma variante y mismos modificadores). PURA. */
export const modifiersKey = (m?: Array<{ id?: number; name: string }>) => (m ?? []).map((x) => x.id ?? x.name).sort().join(',')

/** Operadores que pueden entrar a la caja (los asesores no). PURA. */
export const canLogIn = (o: Pick<PosOperator, 'role'>) => o.role === 'cashier' || o.role === 'supervisor'

// ── Código de emparejamiento (formato) ───────────────────────────────────────

/**
 * Normaliza un código de emparejamiento escrito a mano o pegado: quita espacios y
 * saltos de línea, y ajusta mayúsculas (`MKP-` y sufijo en mayúscula, tenant en
 * hex minúscula). PURA: la usan la caja (habilitar el botón) y el servidor.
 */
export function normalizePairingCode(raw: string): string {
  const s = raw.replace(/\s+/g, '')
  const m = /^mkp-([0-9a-f]{32})-([a-z0-9]{8})$/i.exec(s)
  return m ? `MKP-${m[1].toLowerCase()}-${m[2].toUpperCase()}` : s
}

/** ¿Tiene el formato completo `MKP-<32 hex>-<8 caracteres>`? PURA. */
export const isPairingCode = (raw: string) => /^MKP-[0-9a-f]{32}-[A-HJ-NP-Z2-9]{8}$/.test(normalizePairingCode(raw))

// ── Miniaturas del catálogo (HU-497) ─────────────────────────────────────────

/**
 * URL de la miniatura (160 px, WebP) de una imagen del catálogo: el admin la
 * genera al subir la imagen como `<archivo>.thumb.webp`. Sin imagen o con una
 * URL que no es de imagen → null (la caja muestra las iniciales). PURA.
 */
export function thumbUrlFor(url: string | null | undefined): string | null {
  if (!url || !/^https:\/\//.test(url)) return null
  const clean = url.split(/[?#]/)[0]
  if (clean.endsWith('.thumb.webp')) return clean
  return /\.(jpe?g|png|webp|gif)$/i.test(clean) ? `${clean}.thumb.webp` : null
}

const INITIALS_SKIP = new Set(['de', 'del', 'la', 'las', 'el', 'los', 'en', 'con', 'para', 'por', 'and', 'the', 'of', 'with'])

/** Iniciales para el recuadro sin imagen («Café de origen» → «CO»). PURA. */
export function productInitials(name: string): string {
  const words = name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').split(/[^A-Za-z0-9]+/).filter((w) => (w.length > 1 || /\d/.test(w)) && !INITIALS_SKIP.has(w.toLowerCase()))
  return ((words[0]?.[0] ?? name[0] ?? '?') + (words[1]?.[0] ?? '')).toUpperCase()
}

// ── HU-513 · pantalla para el cliente ────────────────────────────────────────

/** Lo que ve el cliente en la segunda pantalla (sin datos personales ni del cajero). */
export type CustomerDisplayState =
  | { phase: 'idle'; storeName: string; currency: string; decimals: number; locale?: string | null }
  | {
    phase: 'cart'; storeName: string; currency: string; decimals: number; locale?: string | null
    lines: Array<{ name: string; qty: number; price: number; total: number }>
    subtotal: number; discounts: Array<{ label: string; amount: number }>; total: number; credit?: number; due: number
  }
  | { phase: 'thanks'; storeName: string; currency: string; decimals: number; locale?: string | null; total: number; paid: number; change: number; points?: number | null }
  /** HU-505 · QR de pago para que el cliente lo escanee desde la segunda pantalla. */
  | { phase: 'qr'; storeName: string; currency: string; decimals: number; locale?: string | null; label: string; payload: string; amount: number; instructions?: string | null }

export const MAX_DISPLAY_LINES = 60

/**
 * HU-513 · estado de la pantalla del cliente a partir del carrito. Muestra las
 * últimas líneas (las nuevas abajo), los descuentos por separado y lo que se
 * cobra. PURA.
 */
export function customerDisplayCart(input: {
  storeName: string; currency: string; decimals: number; locale?: string | null
  lines: Array<{ name: string; qty: number; unitPrice: number }>
  promotions?: Array<{ name: string; amount: number }>; coupon?: { code: string; amount: number } | null
  manualDiscount?: number; discountLabel?: string; credit?: number | null
}): CustomerDisplayState {
  const base = { storeName: input.storeName, currency: input.currency, decimals: input.decimals, locale: input.locale ?? null }
  if (!input.lines.length) return { phase: 'idle', ...base }
  const lines = input.lines.map((l) => ({ name: l.name, qty: l.qty, price: roundMoney(l.unitPrice, input.decimals), total: roundMoney(l.qty * l.unitPrice, input.decimals) }))
  const subtotal = roundMoney(lines.reduce((n, l) => n + l.total, 0), input.decimals)
  const discounts = [
    ...(input.promotions ?? []).filter((p) => p.amount > 0).map((p) => ({ label: p.name, amount: roundMoney(p.amount, input.decimals) })),
    ...(input.coupon && input.coupon.amount > 0 ? [{ label: input.coupon.code, amount: roundMoney(input.coupon.amount, input.decimals) }] : []),
    ...((input.manualDiscount ?? 0) > 0 ? [{ label: input.discountLabel ?? 'Descuento', amount: roundMoney(input.manualDiscount!, input.decimals) }] : []),
  ]
  const total = roundMoney(Math.max(0, subtotal - discounts.reduce((n, d) => n + d.amount, 0)), input.decimals)
  const credit = input.credit && input.credit > 0 ? roundMoney(Math.min(input.credit, total), input.decimals) : 0
  return {
    phase: 'cart', ...base, lines: lines.slice(-MAX_DISPLAY_LINES), subtotal, discounts, total,
    ...(credit ? { credit } : {}), due: roundMoney(total - credit, input.decimals),
  }
}

/**
 * HU-510 · campos de venta por peso de una variante para guardarla desde el
 * panel. Solo devuelve las llaves que vienen en la solicitud, así un panel que
 * no las envía (o una base sin la migración 122) no se ve afectado. PURA.
 */
export function variantWeightFields(v: { sold_by_weight?: unknown; weight_unit?: unknown; scale_plu?: unknown; tracking?: unknown }): { sold_by_weight?: boolean; weight_unit?: WeightUnit; scale_plu?: string | null; tracking?: TrackingMode } | { error: string } {
  const out: { sold_by_weight?: boolean; weight_unit?: WeightUnit; scale_plu?: string | null; tracking?: TrackingMode } = {}
  // HU-511 · serial o lote al vender (solo si el panel envía el campo).
  if (v.tracking !== undefined) {
    if (!['none', 'serial', 'lot'].includes(String(v.tracking))) return { error: 'Trazabilidad inválida.' }
    out.tracking = v.tracking as TrackingMode
  }
  if (v.sold_by_weight !== undefined) out.sold_by_weight = v.sold_by_weight === true
  if (v.weight_unit !== undefined) {
    if (!(WEIGHT_UNITS as unknown[]).includes(v.weight_unit)) return { error: 'Unidad de peso inválida.' }
    out.weight_unit = v.weight_unit as WeightUnit
  }
  if (v.scale_plu !== undefined) {
    const plu = typeof v.scale_plu === 'string' ? v.scale_plu.trim() : v.scale_plu == null ? '' : String(v.scale_plu)
    if (plu && !/^\d{1,6}$/.test(plu)) return { error: 'El PLU de báscula son de 1 a 6 dígitos.' }
    out.scale_plu = plu || null
  }
  return out
}

// ── HU-512 · metas y comisiones por asesor ──────────────────────────────────

export interface PosGoal { id?: number; operatorId: number; period: string; target: number; commissionPct: number; bonusPct: number }
export interface PosGoalRow extends PosGoal {
  operatorName: string; net: number; tickets: number; progressPct: number; achieved: boolean; commission: number; bonus: number; earned: number; hasGoal: boolean
}

export const isGoalPeriod = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s)

/** Mes ('YYYY-MM') de una fecha en la zona dada (por defecto la de la tienda en Colombia). PURA. */
export function goalPeriodOf(date: Date, timeZone = 'America/Bogota'): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit' }).formatToParts(date)
  return `${parts.find((p) => p.type === 'year')!.value}-${parts.find((p) => p.type === 'month')!.value}`
}

/** Rango [desde, hasta) en UTC de un mes 'YYYY-MM'. PURA. */
export function goalPeriodRange(period: string): { from: string; to: string } {
  const [y, m] = period.split('-').map(Number)
  return { from: new Date(Date.UTC(y, m - 1, 1)).toISOString(), to: new Date(Date.UTC(y, m, 1)).toISOString() }
}

/** Valida y acota una meta del panel. PURA. */
export function validatePosGoal(input: Record<string, unknown>): { ok: true; goal: PosGoal } | { ok: false; error: string } {
  const operatorId = Number(input.operatorId)
  if (!Number.isInteger(operatorId) || operatorId <= 0) return { ok: false, error: 'Elige el asesor.' }
  if (!isGoalPeriod(input.period)) return { ok: false, error: 'Mes inválido.' }
  const target = Math.round(Number(input.target) * 100) / 100
  if (!Number.isFinite(target) || target < 0 || target > 1e12) return { ok: false, error: 'La meta debe ser un monto válido.' }
  const pct = (v: unknown) => { const n = Math.round(Number(v ?? 0) * 100) / 100; return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null }
  const commissionPct = pct(input.commissionPct), bonusPct = pct(input.bonusPct)
  if (commissionPct === null || bonusPct === null) return { ok: false, error: 'Los porcentajes van de 0 a 100.' }
  return { ok: true, goal: { operatorId, period: input.period, target, commissionPct, bonusPct } }
}

/**
 * Avance y comisión de un asesor. La comisión es el % sobre las ventas netas
 * (sin propinas ni devoluciones); el bono es un % adicional sobre las mismas
 * ventas, solo si se cumple la meta (meta 0 = sin bono). PURA.
 */
export function goalProgress(goal: Pick<PosGoal, 'target' | 'commissionPct' | 'bonusPct'>, net: number, decimals = 2): { progressPct: number; achieved: boolean; commission: number; bonus: number; earned: number } {
  const n = Math.max(0, net)
  const progressPct = goal.target > 0 ? Math.round((n / goal.target) * 1000) / 10 : 0
  const achieved = goal.target > 0 && n >= goal.target
  const commission = roundMoney((n * goal.commissionPct) / 100, decimals)
  const bonus = achieved ? roundMoney((n * goal.bonusPct) / 100, decimals) : 0
  return { progressPct, achieved, commission, bonus, earned: roundMoney(commission + bonus, decimals) }
}

/** Ventas netas por asesor a partir de los pedidos del mes (total − propina − devuelto). PURA. */
export function netSalesBySalesperson(orders: Array<{ salesperson_id: number | null; total: number | string; tip_amount?: number | string | null; refunded_amount?: number | string | null }>): Map<number, { net: number; tickets: number }> {
  const out = new Map<number, { net: number; tickets: number }>()
  for (const o of orders) {
    if (o.salesperson_id == null) continue
    const net = Number(o.total) - Number(o.tip_amount ?? 0) - Number(o.refunded_amount ?? 0)
    const cur = out.get(o.salesperson_id) ?? { net: 0, tickets: 0 }
    out.set(o.salesperson_id, { net: Math.round((cur.net + net) * 100) / 100, tickets: cur.tickets + 1 })
  }
  return out
}

// ── HU-523 · metas por sede ─────────────────────────────────────────────────

export interface LocationGoalRow {
  locationId: number
  locationName: string
  /** Meta de la sede (null = sin meta). */
  target: number | null
  goalId: number | null
  net: number
  tickets: number
  progressPct: number
  achieved: boolean
  /** Suma de las metas de los asesores asignados a esta sede. */
  advisorTargets: number
  /** Asesores con meta en esta sede. */
  advisors: number
  /** Meta de la sede − suma de metas de sus asesores (null sin meta de sede). Negativo: los asesores suman más que la sede. */
  gap: number | null
}

/**
 * Avance por sede: ventas netas de la caja (total − propina − reembolsado) por la
 * sede de la caja que vendió, meta de la sede y cuadre con las metas de sus
 * asesores (cada asesor cuenta en la sede cuando tiene exactamente esa sede
 * asignada; los asignados a varias o a todas se informan aparte). PURA.
 */
export function buildLocationGoals(input: {
  locations: Array<{ id: number; name: string }>
  goals: Array<{ id: number; location_id: number; target: number }>
  orders: Array<{ pos_device_id: number | null; total: number | string; tip_amount?: number | string | null; refunded_amount?: number | string | null }>
  deviceLocation: Map<number, number>
  advisorGoals: Array<{ operator_id: number; target: number }>
  operatorLocations: Map<number, number[] | null>
}): { rows: LocationGoalRow[]; unassignedAdvisorTargets: number } {
  const sales = new Map<number, { net: number; tickets: number }>()
  for (const o of input.orders) {
    const loc = o.pos_device_id != null ? input.deviceLocation.get(o.pos_device_id) : undefined
    if (loc == null) continue
    const net = Number(o.total) - Number(o.tip_amount ?? 0) - Number(o.refunded_amount ?? 0)
    const cur = sales.get(loc) ?? { net: 0, tickets: 0 }
    sales.set(loc, { net: Math.round((cur.net + net) * 100) / 100, tickets: cur.tickets + 1 })
  }
  const advisorByLoc = new Map<number, { sum: number; n: number }>()
  let unassigned = 0
  for (const g of input.advisorGoals) {
    const locs = input.operatorLocations.get(g.operator_id) ?? null
    if (locs && locs.length === 1) {
      const cur = advisorByLoc.get(locs[0]) ?? { sum: 0, n: 0 }
      advisorByLoc.set(locs[0], { sum: Math.round((cur.sum + Number(g.target)) * 100) / 100, n: cur.n + 1 })
    } else unassigned = Math.round((unassigned + Number(g.target)) * 100) / 100
  }
  const goals = new Map(input.goals.map((g) => [g.location_id, g]))
  const ids = new Set<number>([...input.locations.map((l) => l.id), ...goals.keys(), ...sales.keys()])
  const names = new Map(input.locations.map((l) => [l.id, l.name]))
  const rows = [...ids].map((locationId) => {
    const g = goals.get(locationId)
    const sv = sales.get(locationId) ?? { net: 0, tickets: 0 }
    const adv = advisorByLoc.get(locationId) ?? { sum: 0, n: 0 }
    const target = g ? Number(g.target) : null
    const net = Math.max(0, sv.net)
    return {
      locationId, locationName: names.get(locationId) ?? `#${locationId}`, target, goalId: g?.id ?? null,
      net: sv.net, tickets: sv.tickets,
      progressPct: target && target > 0 ? Math.round((net / target) * 1000) / 10 : 0,
      achieved: !!target && target > 0 && net >= target,
      advisorTargets: adv.sum, advisors: adv.n,
      gap: target == null ? null : Math.round((target - adv.sum) * 100) / 100,
    }
  }).sort((a, b) => a.locationName.localeCompare(b.locationName))
  return { rows, unassignedAdvisorTargets: unassigned }
}

/** Valida una meta de sede del panel. PURA. */
export function validateLocationGoal(input: Record<string, unknown>): { ok: true; goal: { locationId: number; period: string; target: number } } | { ok: false; error: string } {
  const locationId = Number(input.locationId)
  if (!Number.isInteger(locationId) || locationId <= 0) return { ok: false, error: 'Elige la sede.' }
  if (!isGoalPeriod(input.period)) return { ok: false, error: 'Mes inválido.' }
  const target = Math.round(Number(input.target) * 100) / 100
  if (!Number.isFinite(target) || target <= 0 || target > 1e12) return { ok: false, error: 'La meta debe ser mayor que cero.' }
  return { ok: true, goal: { locationId, period: input.period as string, target } }
}

// ── HU-524 · supervisores de sede en el panel ───────────────────────────────

/**
 * ¿Un usuario con alcance `scope` (sedes) puede gestionar a un asesor con sedes
 * `operatorLocations`? Sin alcance (null) = administración completa. Un asesor de
 * TODAS las sedes (null) o con alguna sede fuera del alcance solo lo gestiona un Admin. PURA.
 */
export function operatorInScope(operatorLocations: number[] | null | undefined, scope: number[] | null): boolean {
  if (scope === null) return true
  if (!operatorLocations || !operatorLocations.length) return false
  return operatorLocations.every((l) => scope.includes(l))
}

/** ¿La sede está en el alcance? PURA. */
export const locationInScope = (locationId: number | null | undefined, scope: number[] | null): boolean =>
  scope === null || (locationId != null && scope.includes(locationId))

// ── HU-525 · color de la tienda en la caja ───────────────────────────────────

/**
 * Paleta de la caja a partir del acento de la tienda: `primary`/`dark` como
 * «R G B» (formato de las variables --brand-*) y el color de texto sobre el
 * acento con contraste suficiente. null si el color no es un #RRGGBB válido. PURA.
 */
export function posBrandPalette(hex: string | null | undefined): { primary: string; dark: string; contrast: '#fff' | '#111827' } | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex ?? '').trim())
  if (!m) return null
  const n = parseInt(m[1], 16)
  const rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  const lin = (c: number) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
  const lum = 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2])
  // Contraste WCAG contra blanco y contra el texto oscuro; gana el mayor.
  const vsWhite = 1.05 / (lum + 0.05)
  const vsDark = (lum + 0.05) / (0.0137 + 0.05)
  const dark = rgb.map((c) => Math.round(c * 0.85))
  return { primary: rgb.join(' '), dark: dark.join(' '), contrast: vsWhite >= vsDark ? '#fff' : '#111827' }
}

// ── HU-526 · resumen de metas por correo ────────────────────────────────────

/** Día de la semana (0 = domingo) y día del mes en la zona de la tienda. PURA. */
function localDay(date: Date, timeZone: string): { weekday: number; day: number } {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', day: 'numeric' }).formatToParts(date)
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.find((p) => p.type === 'weekday')!.value)
  return { weekday: wd, day: Number(parts.find((p) => p.type === 'day')!.value) }
}

/** Mes anterior de 'YYYY-MM'. PURA. */
export function previousGoalPeriod(period: string): string {
  const [y, m] = period.split('-').map(Number)
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7)
}

/**
 * ¿Toca enviar el resumen de metas? El barrido corre a diario:
 *   - cierre de mes: la primera corrida del mes (días 1–7) envía el resultado FINAL del mes anterior;
 *   - semanal: cada lunes envía el avance del mes en curso (máximo uno cada 6 días).
 * Devuelve el mes a resumir o null. PURA.
 */
export function goalsDigestDue(enabled: boolean, lastSentAt: string | null, now: Date, timeZone = 'America/Bogota'): { period: string; final: boolean } | null {
  if (!enabled) return null
  const period = goalPeriodOf(now, timeZone)
  const last = lastSentAt ? new Date(lastSentAt) : null
  const valid = last && !Number.isNaN(last.getTime())
  const { weekday, day } = localDay(now, timeZone)
  if (day <= 7 && (!valid || goalPeriodOf(last!, timeZone) < period)) return { period: previousGoalPeriod(period), final: true }
  if (weekday === 1 && (!valid || now.getTime() - last!.getTime() >= 6 * 86400_000)) return { period, final: false }
  return null
}

const escHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string)
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
export const goalPeriodLabel = (period: string) => { const [y, m] = period.split('-').map(Number); return `${MONTHS[m - 1]} de ${y}` }

const bar = (pct: number, ok: boolean) => `<div style="background:#f1f2f5;border-radius:6px;height:8px;width:100%"><div style="background:${ok ? '#16a34a' : '#4f46e5'};border-radius:6px;height:8px;width:${Math.max(0, Math.min(100, pct))}%"></div></div>`
const shell = (store: string, body: string) => `<div style="font-family:system-ui,sans-serif;max-width:560px;margin:auto;color:#1f2937">${body}<p style="color:#6b7280;font-size:12px;margin-top:24px">${escHtml(store)} · resumen automático de metas del punto de venta. Las cifras son ventas netas (sin propinas ni devoluciones).</p></div>`

/** Correo de un asesor con su avance y lo que lleva ganado. PURA. */
export function renderAdvisorGoalDigest(o: { storeName: string; period: string; final: boolean; row: Pick<PosGoalRow, 'operatorName' | 'target' | 'net' | 'tickets' | 'progressPct' | 'achieved' | 'earned' | 'bonus'>; money: (n: number) => string }): { subject: string; html: string } {
  const r = o.row
  const label = goalPeriodLabel(o.period)
  const subject = o.final ? `Tu resultado de ${label}: ${r.progressPct}% de la meta` : `Tu avance de ${label}: ${r.progressPct}% de la meta`
  const missing = Math.max(0, r.target - r.net)
  const html = shell(o.storeName, `<p>Hola, <strong>${escHtml(r.operatorName)}</strong>.</p>
    <p>${o.final ? `Así cerraste ${label}` : `Así vas en ${label}`}:</p>
    <p style="font-size:20px;margin:8px 0"><strong>${o.money(r.net)}</strong> de ${o.money(r.target)} · ${r.progressPct}%${r.achieved ? ' · ¡meta cumplida!' : ''}</p>
    ${bar(r.progressPct, r.achieved)}
    <p>${r.tickets} venta(s)${!r.achieved && !o.final ? ` · te faltan <strong>${o.money(missing)}</strong>` : ''}.</p>
    <p>${o.final ? 'Comisión del mes' : 'Comisión acumulada'}: <strong>${o.money(r.earned)}</strong>${r.bonus > 0 ? ` (incluye bono ${o.money(r.bonus)})` : ''}.</p>`)
  return { subject, html }
}

/** Correo de un supervisor de sede: sus sedes y los asesores en su alcance. PURA. */
export function renderSupervisorGoalDigest(o: { storeName: string; period: string; final: boolean; locations: Array<Pick<LocationGoalRow, 'locationName' | 'target' | 'net' | 'progressPct' | 'achieved'>>; advisors: Array<Pick<PosGoalRow, 'operatorName' | 'target' | 'net' | 'progressPct' | 'achieved' | 'earned'>>; money: (n: number) => string }): { subject: string; html: string } {
  const label = goalPeriodLabel(o.period)
  const subject = o.final ? `Cierre de metas de ${label}` : `Avance de metas de ${label}`
  const td = 'style="padding:6px 8px;border-top:1px solid #e6e8eb"'
  const locs = o.locations.map((l) => `<tr><td ${td}>${escHtml(l.locationName)}</td><td ${td} align="right">${o.money(l.net)}</td><td ${td} align="right">${l.target ? `${o.money(l.target)} · ${l.progressPct}%${l.achieved ? ' ✓' : ''}` : 'sin meta'}</td></tr>`).join('')
  const advs = [...o.advisors].sort((a, b) => b.progressPct - a.progressPct).map((a) => `<tr><td ${td}>${escHtml(a.operatorName)}</td><td ${td} align="right">${o.money(a.net)}</td><td ${td} align="right">${a.target ? `${a.progressPct}%${a.achieved ? ' ✓' : ''}` : 'sin meta'}</td><td ${td} align="right">${o.money(a.earned)}</td></tr>`).join('')
  const html = shell(o.storeName, `<p>${o.final ? `Resultado final de ${label}` : `Avance de ${label}`} en tus sedes.</p>
    ${locs ? `<table style="width:100%;border-collapse:collapse;font-size:14px"><tr><th align="left">Sede</th><th align="right">Ventas netas</th><th align="right">Meta</th></tr>${locs}</table>` : ''}
    ${advs ? `<h3 style="font-size:15px;margin-top:20px">Asesores</h3><table style="width:100%;border-collapse:collapse;font-size:14px"><tr><th align="left">Asesor</th><th align="right">Ventas</th><th align="right">Avance</th><th align="right">A pagar</th></tr>${advs}</table>` : '<p>No hay asesores con meta en tus sedes.</p>'}`)
  return { subject, html }
}

/** Valida el correo opcional de un asesor (vacío = quitarlo). PURA. */
export function normalizeOperatorEmail(v: unknown): { ok: true; email: string | null } | { ok: false; error: string } {
  const e = typeof v === 'string' ? v.trim().toLowerCase() : ''
  if (!e) return { ok: true, email: null }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) || e.length > 200) return { ok: false, error: 'Correo inválido.' }
  return { ok: true, email: e }
}

/** Valida un supervisor de sede del panel. PURA. */
export function validatePanelSupervisor(input: Record<string, unknown>): { ok: true; value: { email: string; locationIds: number[] } } | { ok: false; error: string } {
  const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : ''
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 200) return { ok: false, error: 'Correo inválido.' }
  const ids = Array.isArray(input.locationIds) ? [...new Set(input.locationIds.map(Number).filter((n) => Number.isInteger(n) && n > 0))] : []
  if (!ids.length) return { ok: false, error: 'Elige al menos una sede.' }
  return { ok: true, value: { email, locationIds: ids.slice(0, 200) } }
}

// ── HU-503 · pedir a otra sede (pasillo infinito) ───────────────────────────

/** Valida un pedido a otra sede antes de cobrarlo. Devuelve el motivo o null. PURA. */
export function validateAisle(a: AisleOrder | null | undefined, ctx: { deviceLocationId: number; hasCustomer: boolean; hasCredit?: boolean }): string | null {
  if (!a) return null
  if (!Number.isInteger(a.sourceLocationId) || a.sourceLocationId <= 0) return 'elige la sede que despacha'
  if (a.sourceLocationId === ctx.deviceLocationId) return 'la sede que despacha debe ser otra'
  if (!ctx.hasCustomer) return 'el pedido a otra sede requiere un cliente'
  if (ctx.hasCredit) return 'el pedido a otra sede no se puede vender a crédito'
  if (a.method !== 'pickup' && a.method !== 'shipping') return 'elige cómo lo recibe el cliente'
  if (a.method === 'shipping') {
    const addr = a.address
    if (!addr || (addr.address ?? '').trim().length < 5 || (addr.city ?? '').trim().length < 2) return 'falta la dirección de envío'
    if (!/^\+?[\d\s-]{7,20}$/.test((a.phone ?? '').trim())) return 'falta un teléfono de contacto válido'
  }
  return null
}

/**
 * Sedes que pueden despachar todas las líneas (disponible ≥ lo pedido), sin la
 * sede de la caja, ordenadas por menor faltante y luego por mayor disponible.
 * Las variantes sin inventario por sede no restringen. PURA.
 */
export function aisleSources(
  lines: Array<{ variantId: number; qty: number }>,
  stock: Array<{ variantId: number; byLocation: Array<{ locationId: number; name: string; available: number }> }>,
  deviceLocationId: number,
): Array<{ locationId: number; name: string; covers: boolean; short: number }> {
  const need = new Map<number, number>()
  for (const l of lines) need.set(l.variantId, (need.get(l.variantId) ?? 0) + l.qty)
  const tracked = stock.filter((s) => need.has(s.variantId) && s.byLocation.length)
  const locs = new Map<number, string>()
  for (const s of tracked) for (const b of s.byLocation) if (b.locationId !== deviceLocationId) locs.set(b.locationId, b.name)
  return [...locs].map(([locationId, name]) => {
    let short = 0
    for (const s of tracked) {
      const avail = s.byLocation.find((b) => b.locationId === locationId)?.available ?? 0
      short += Math.max(0, (need.get(s.variantId) ?? 0) - avail)
    }
    const total = tracked.reduce((n, s) => n + (s.byLocation.find((b) => b.locationId === locationId)?.available ?? 0), 0)
    return { locationId, name, covers: short === 0, short: Math.round(short * 1000) / 1000, total }
  }).sort((a, b) => a.short - b.short || b.total - a.total).map(({ total: _t, ...r }) => r)
}

// ── HU-511 · seriales, lotes y vencimientos ─────────────────────────────────

/** Normaliza un serial o lote: sin espacios sobrantes, mayúsculas, solo caracteres imprimibles. PURA. */
export function normalizeTraceCode(code: unknown, max = 80): string | null {
  if (typeof code !== 'string') return null
  const c = code.replace(/[\u0000-\u001f\u007f]/g, '').trim().replace(/\s+/g, ' ').toUpperCase().slice(0, max)
  return c.length ? c : null
}

export const isIsoDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`))

/**
 * Valida la trazabilidad de una línea según el modo de la variante. Serial: un
 * serial distinto por unidad (cantidad entera). Lote: código obligatorio y
 * vencimiento opcional (AAAA-MM-DD). Devuelve el motivo o null. PURA.
 */
export function validateLineTrace(qty: number, mode: TrackingMode | null | undefined, trace: LineTrace | null | undefined): string | null {
  if (!mode || mode === 'none') return null
  if (mode === 'serial') {
    const s = (trace?.serials ?? []).map((x) => normalizeTraceCode(x)).filter(Boolean) as string[]
    if (!Number.isInteger(qty)) return 'los productos con serial se venden por unidad'
    if (s.length !== qty) return `faltan seriales (${s.length} de ${qty})`
    if (new Set(s).size !== s.length) return 'hay seriales repetidos'
    return null
  }
  if (!normalizeTraceCode(trace?.lot, 60)) return 'falta el lote'
  if (trace?.expiresOn != null && trace.expiresOn !== '' && !isIsoDate(trace.expiresOn)) return 'vencimiento inválido'
  return null
}

/** Estado de un vencimiento frente a hoy: vencido, por vencer (≤ días) o vigente. PURA. */
export function expiryStatus(expiresOn: string | null | undefined, today: string, soonDays = 30): 'expired' | 'soon' | 'ok' | null {
  if (!expiresOn || !isIsoDate(expiresOn) || !isIsoDate(today)) return null
  const days = Math.round((Date.parse(`${expiresOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)
  return days < 0 ? 'expired' : days <= soonDays ? 'soon' : 'ok'
}

/** Seriales repetidos dentro de un carrito (mismo producto). PURA. */
export function duplicateSerials(lines: Array<{ variantId: number; trace?: LineTrace | null }>): string[] {
  const seen = new Set<string>(), dup = new Set<string>()
  for (const l of lines) for (const raw of l.trace?.serials ?? []) {
    const c = normalizeTraceCode(raw)
    if (!c) continue
    const k = `${l.variantId}:${c}`
    if (seen.has(k)) dup.add(c); else seen.add(k)
  }
  return [...dup]
}

// ── HU-506 · datáfono integrado (agente local) ──────────────────────────────

/** Solicitud al agente: el monto va en la moneda de la tienda; `reference` es la del intento (idempotente). */
export interface TerminalChargeRequest { amount: number; currency: string; reference: string; ticket?: string | null }
export type TerminalChargeResult =
  | { status: 'approved'; authCode: string; last4: string | null; brand: string | null; receipt?: string | null }
  | { status: 'declined'; message: string }
  | { status: 'pending' }
  | { status: 'error'; message: string }

/**
 * Interpreta la respuesta del agente del datáfono (cualquier marca, protocolo en
 * docs/POS-AGENTE-LOCAL.md). Nunca acepta datos de tarjeta completos: solo los
 * últimos 4 dígitos y la autorización. PURA.
 */
export function parseTerminalResponse(body: unknown): TerminalChargeResult {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
  const status = str(b.status, 20).toLowerCase()
  if (status === 'approved') {
    const authCode = str(b.authCode ?? b.auth_code, 20).replace(/[^A-Za-z0-9]/g, '')
    if (!authCode) return { status: 'error', message: 'El datáfono aprobó sin número de autorización.' }
    // Solo exactamente 4 dígitos: un número de tarjeta completo nunca se guarda (ni recortado).
    const last4 = typeof b.last4 === 'string' ? b.last4.trim() : ''
    return { status: 'approved', authCode, last4: /^\d{4}$/.test(last4) ? last4 : null, brand: str(b.brand, 20) || null, receipt: str(b.receipt, 2000) || null }
  }
  if (status === 'declined') return { status: 'declined', message: str(b.message, 140) || 'Transacción rechazada.' }
  if (status === 'pending') return { status: 'pending' }
  return { status: 'error', message: str(b.message, 140) || 'Respuesta inválida del datáfono.' }
}

/** Referencia del pago con datáfono para el arqueo. PURA. */
export function terminalTenderReference(r: { authCode: string; last4: string | null; brand: string | null }): string {
  return [r.brand, r.last4 ? `*${r.last4}` : null, `Aut ${r.authCode}`].filter(Boolean).join(' ').slice(0, 60)
}
