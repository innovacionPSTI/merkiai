/**
 * HU-179 · Ruteo de fulfillment: qué sede despacha cada pedido.
 *
 * - `default` (comportamiento histórico): la sede predeterminada.
 * - `auto`: entre las sedes activas que despachan (`ships_orders`) y tienen
 *   disponible TODO el pedido en el ledger, la más cercana al cliente (misma
 *   ciudad > mismo departamento > predeterminada). Si ninguna lo cubre, queda en
 *   la predeterminada con estado `uncovered` para que el operador decida (AC-4).
 * - Retiro en tienda: la sede de retiro (`pickup`).
 * - Reasignación manual (`manual`) mientras no exista guía; si el pedido ya
 *   descontó inventario, la salida se mueve de sede en el ledger.
 *
 * La asignación se fija UNA vez (al aplicar la venta o al generar la guía) y la
 * leen el ledger (salida/reverso) y la guía (origen) → siempre coinciden.
 */
import type { Db } from '../client'
import { resolveVariantConsumptions, planSaleMovements, type SaleMovementIntent } from './sale-ledger'
import { appendMovement, type MovementInput } from './stock-movements'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any

export type RoutingMode = 'default' | 'auto'
export type FulfillmentRouting = 'default' | 'auto' | 'manual' | 'pickup' | 'uncovered'

export interface RoutingCandidate {
  id: number
  name?: string
  city: string | null
  department: string | null
  is_default: boolean
}

export interface RoutingDecision {
  locationId: number | null
  routing: FulfillmentRouting
}

export interface ShipOrigin {
  locationId: number
  name: string
  street: string | null
  city: string | null
  department: string | null
  postalCode: string | null
  phone: string | null
}

// ── Puras ─────────────────────────────────────────────────────────────────────

/** Normaliza un lugar para comparar ("Bogotá D.C." ≈ "bogota dc"). PURO. */
export function normalizePlace(s: string | null | undefined): string {
  return (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}

/** ¿La sede cubre todas las necesidades? Sin necesidades (catálogo simple) siempre cubre. PURO. */
export function covers(needs: SaleMovementIntent[], avail: Map<string, number>, locationId: number): boolean {
  return needs.every((n) => (avail.get(`${n.stock_item_id}:${locationId}`) ?? 0) >= n.qty_base)
}

/**
 * Elige la sede de despacho en modo `auto`. PURO.
 * Cubre todo el pedido → la más cercana (ciudad 2 pts, departamento 1 pt; empate:
 * predeterminada y luego id menor). Ninguna cubre → predeterminada + `uncovered`.
 */
export function chooseFulfillmentLocation(
  candidates: RoutingCandidate[],
  needs: SaleMovementIntent[],
  avail: Map<string, number>,
  dest: { city?: string | null; department?: string | null },
): RoutingDecision {
  const fallback = candidates.find((c) => c.is_default)?.id ?? candidates[0]?.id ?? null
  const covering = candidates.filter((c) => covers(needs, avail, c.id))
  if (!covering.length) return { locationId: fallback, routing: candidates.length ? 'uncovered' : 'default' }
  const city = normalizePlace(dest.city), dep = normalizePlace(dest.department)
  const score = (c: RoutingCandidate) =>
    (city && normalizePlace(c.city) === city ? 2 : 0) + (dep && normalizePlace(c.department) === dep ? 1 : 0)
  const best = [...covering].sort((a, b) =>
    score(b) - score(a) || Number(b.is_default) - Number(a.is_default) || a.id - b.id)[0]
  return { locationId: best.id, routing: 'auto' }
}

// ── Datos ─────────────────────────────────────────────────────────────────────

/** Disponible del ledger por (ítem, sede) para las necesidades dadas. */
export async function loadLocationAvailability(db: Db, needs: SaleMovementIntent[], locationIds: number[]): Promise<Map<string, number>> {
  const avail = new Map<string, number>()
  if (!needs.length || !locationIds.length) return avail
  const { data } = await t(db).from('stock_item_available').select('stock_item_id, location_id, available')
    .in('stock_item_id', needs.map((n) => n.stock_item_id)).in('location_id', locationIds)
  for (const r of (data ?? []) as Array<{ stock_item_id: number; location_id: number; available: number | string }>) {
    const k = `${r.stock_item_id}:${r.location_id}`
    avail.set(k, (avail.get(k) ?? 0) + Number(r.available ?? 0))
  }
  return avail
}

interface RoutingOrder {
  tenant_id: string
  items: Array<{ variant_id: number; qty: number }>
  fulfillment_method: string | null
  pickup_location_id: number | null
  fulfillment_location_id: number | null
  fulfillment_routing: FulfillmentRouting | null
  shipping_addr: { city?: string | null; department?: string | null } | null
  stock_applied: boolean
  stock_restored: boolean
  has_shipment: boolean
}

/** Pedido con los campos de ruteo; `null` si no existe o la migración e17/86 no corrió. */
async function loadRoutingOrder(db: Db, orderNumber: string): Promise<RoutingOrder | null> {
  const { data, error } = await t(db).from('orders')
    .select('tenant_id, items, fulfillment_method, pickup_location_id, fulfillment_location_id, fulfillment_routing, shipping_addr, stock_applied, stock_restored, skydropx_shipment_id, tracking_number')
    .eq('order_number', orderNumber).maybeSingle()
  if (error || !data) return null
  const items = ((data.items ?? []) as Array<{ variant_id?: number; qty?: number }>)
    .filter((i) => i.variant_id && i.qty).map((i) => ({ variant_id: i.variant_id as number, qty: i.qty as number }))
  return {
    tenant_id: data.tenant_id, items,
    fulfillment_method: data.fulfillment_method ?? null,
    pickup_location_id: data.pickup_location_id ?? null,
    fulfillment_location_id: data.fulfillment_location_id ?? null,
    fulfillment_routing: data.fulfillment_routing ?? null,
    shipping_addr: data.shipping_addr ?? null,
    stock_applied: !!data.stock_applied, stock_restored: !!data.stock_restored,
    has_shipment: !!(data.skydropx_shipment_id || data.tracking_number),
  }
}

async function routingMode(db: Db): Promise<RoutingMode> {
  const { data, error } = await t(db).from('store_config').select('fulfillment_routing_mode').limit(1).maybeSingle()
  return !error && data?.fulfillment_routing_mode === 'auto' ? 'auto' : 'default'
}

/** Sedes activas que despachan pedidos a domicilio. */
export async function listShippingLocations(db: Db): Promise<RoutingCandidate[]> {
  const { data, error } = await t(db).from('locations').select('id, name, city, department, is_default, kind, ships_orders').eq('active', true)
  if (error) return []
  return ((data ?? []) as Array<Record<string, unknown>>)
    .filter((r) => r.ships_orders !== false && r.kind !== 'consignment')
    .map((r) => ({ id: r.id as number, name: r.name as string, city: (r.city as string) ?? null, department: (r.department as string) ?? null, is_default: !!r.is_default }))
}

async function salePlan(db: Db, items: RoutingOrder['items']): Promise<SaleMovementIntent[]> {
  const consumptions = await resolveVariantConsumptions(db, items.map((i) => i.variant_id))
  return planSaleMovements(items, consumptions)
}

/** Decide (sin persistir) la sede de un pedido. */
export async function decideFulfillmentLocation(db: Db, order: Pick<RoutingOrder, 'items' | 'fulfillment_method' | 'pickup_location_id' | 'shipping_addr'>): Promise<RoutingDecision> {
  if (order.fulfillment_method === 'pickup' && order.pickup_location_id) return { locationId: order.pickup_location_id, routing: 'pickup' }
  const candidates = await listShippingLocations(db)
  const fallback = candidates.find((c) => c.is_default)?.id ?? candidates[0]?.id ?? null
  if ((await routingMode(db)) === 'default') return { locationId: fallback, routing: 'default' }
  const needs = await salePlan(db, order.items)
  const avail = await loadLocationAvailability(db, needs, candidates.map((c) => c.id))
  return chooseFulfillmentLocation(candidates, needs, avail, order.shipping_addr ?? {})
}

/**
 * Sede de despacho del pedido: la ya asignada o la decide y la fija (una sola
 * vez, sin pisar una asignación concurrente). Devuelve `null` si no hay sedes o
 * si la migración e17/86 aún no corrió (el llamador usa su comportamiento previo).
 */
export async function ensureFulfillmentLocation(db: Db, orderNumber: string): Promise<RoutingDecision | null> {
  const order = await loadRoutingOrder(db, orderNumber)
  if (!order) return null
  if (order.fulfillment_location_id) return { locationId: order.fulfillment_location_id, routing: order.fulfillment_routing ?? 'default' }
  const decision = await decideFulfillmentLocation(db, order)
  if (!decision.locationId) return decision
  const { data } = await t(db).from('orders')
    .update({ fulfillment_location_id: decision.locationId, fulfillment_routing: decision.routing, updated_at: new Date().toISOString() })
    .eq('order_number', orderNumber).is('fulfillment_location_id', null).select('fulfillment_location_id, fulfillment_routing').maybeSingle()
  if (data) return decision
  const again = await loadRoutingOrder(db, orderNumber) // otro proceso la fijó primero
  return again?.fulfillment_location_id ? { locationId: again.fulfillment_location_id, routing: again.fulfillment_routing ?? 'default' } : decision
}

/** Origen de la guía: datos de la sede asignada (los vacíos los completa la config de envíos). */
export async function getShipOriginForOrder(db: Db, orderNumber: string): Promise<ShipOrigin | null> {
  const decision = await ensureFulfillmentLocation(db, orderNumber)
  if (!decision?.locationId) return null
  return loadShipOrigin(db, decision.locationId)
}

async function loadShipOrigin(db: Db, locationId: number): Promise<ShipOrigin | null> {
  const { data, error } = await t(db).from('locations').select('id, name, address, city, department, postal_code, phone').eq('id', locationId).maybeSingle()
  if (error || !data) return null
  return {
    locationId: data.id, name: data.name, street: data.address ?? null, city: data.city ?? null,
    department: data.department ?? null, postalCode: data.postal_code ?? null, phone: data.phone ?? null,
  }
}

/**
 * HU-179 AC-3 · Origen con el que se COTIZA el envío de un carrito: la sede que
 * despacharía el pedido con las mismas reglas que se aplicarán al pagarlo
 * (modo default/auto, disponibilidad y cercanía). `null` si no hay sedes o la
 * migración e17/86 no corrió (se cotiza con el origen de la config de envíos).
 */
export async function decideShipOriginForCart(
  db: Db, lines: Array<{ variant_id: number; qty: number }>, dest: { city?: string | null; department?: string | null },
): Promise<ShipOrigin | null> {
  const valid = lines.filter((l) => Number.isFinite(l.variant_id) && l.qty > 0)
  const decision = await decideFulfillmentLocation(db, { items: valid, fulfillment_method: 'shipping', pickup_location_id: null, shipping_addr: dest })
  return decision.locationId ? loadShipOrigin(db, decision.locationId) : null
}

/**
 * Reasigna a mano la sede de un pedido a domicilio (sin guía). Si ya descontó
 * inventario, mueve la salida del ledger: entrada en la sede anterior y salida
 * en la nueva (misma cantidad), trazadas al pedido.
 */
export async function reassignFulfillmentLocation(
  db: Db, orderNumber: string, locationId: number, opts: { force?: boolean } = {},
): Promise<{ ok: true; moved: number } | { ok: false; error: string; status: number; code?: 'insufficient' }> {
  const order = await loadRoutingOrder(db, orderNumber)
  if (!order) return { ok: false, error: 'Pedido no encontrado', status: 404 }
  if (order.fulfillment_method === 'pickup') return { ok: false, error: 'Los pedidos de retiro salen de su punto de retiro', status: 409 }
  if (order.has_shipment) return { ok: false, error: 'El pedido ya tiene guía: no se puede cambiar la sede', status: 409 }
  const candidates = await listShippingLocations(db)
  if (!candidates.some((c) => c.id === locationId)) return { ok: false, error: 'Sede no válida para despachar', status: 422 }
  const from = order.fulfillment_location_id ?? candidates.find((c) => c.is_default)?.id ?? null
  if (from === locationId) {
    await t(db).from('orders').update({ fulfillment_location_id: locationId, fulfillment_routing: 'manual', updated_at: new Date().toISOString() }).eq('order_number', orderNumber)
    return { ok: true, moved: 0 }
  }

  let moved = 0
  if (order.stock_applied && !order.stock_restored) {
    const plan = await salePlan(db, order.items)
    const stamp = Date.now().toString(36)
    const leg = (m: SaleMovementIntent, location: number | null, type: 'sale' | 'return', reason: string, key: string): MovementInput => ({
      tenant_id: order.tenant_id, stock_item_id: m.stock_item_id, qty: m.qty_base, uom_factor: 1, ref_type: 'order', ref_id: orderNumber,
      location_id: location, movement_type: type, reason, op_key: `${key}:${orderNumber}:${m.stock_item_id}:${stamp}`,
    })
    const done: SaleMovementIntent[] = []
    for (const m of plan) {
      // HU-177 AC-4: la salida en la sede nueva es atómica y, salvo `force`, no
      // puede dejarla en negativo. Si falla a mitad, se deshace lo ya movido.
      const out = await appendMovement(db, leg(m, locationId, 'sale', 'Reasignación de despacho', 'reroute-out'), { allowNegative: !!opts.force })
      if (out.status === 'insufficient') {
        for (const d of done) {
          await appendMovement(db, leg(d, locationId, 'return', 'Reasignación cancelada', 'reroute-undo-in'))
          await appendMovement(db, leg(d, from, 'sale', 'Reasignación cancelada', 'reroute-undo-out'))
        }
        return { ok: false, status: 409, code: 'insufficient', error: 'La sede elegida no tiene stock suficiente para este pedido' }
      }
      await appendMovement(db, leg(m, from, 'return', 'Reasignación de despacho (sale de esta sede)', 'reroute-in'))
      done.push(m)
      moved += 1
    }
  }
  const { error } = await t(db).from('orders')
    .update({ fulfillment_location_id: locationId, fulfillment_routing: 'manual', updated_at: new Date().toISOString() })
    .eq('order_number', orderNumber)
  if (error) return { ok: false, error: error.message, status: 500 }
  return { ok: true, moved }
}

/** Nº de pedidos sin sede con stock suficiente (aviso en el panel). */
export async function countUncoveredOrders(db: Db): Promise<number> {
  const { count, error } = await t(db).from('orders').select('id', { count: 'exact', head: true })
    .eq('fulfillment_routing', 'uncovered').in('status', ['pending', 'processing'])
  return error ? 0 : count ?? 0
}
