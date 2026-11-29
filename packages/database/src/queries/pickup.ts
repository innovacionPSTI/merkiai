/**
 * HU-110 / HU-181 · Retiro en tienda (click & collect) con stock por ubicación.
 *
 * Puntos de retiro = ubicaciones activas con `allows_pickup`. Para cada uno se
 * calcula si puede despachar el carrito con el disponible del ledger en ESA
 * ubicación. Las variantes no enlazadas al inventario (stock simple del
 * catálogo) no tienen desglose por sede: no restringen el punto (el stock
 * global ya lo valida el checkout).
 */
import type { Db } from '../client'
import { resolveVariantConsumptions, planSaleMovements } from './sale-ledger'

export interface PickupPoint {
  id: number
  name: string
  address: string | null
  city: string | null
  department: string | null
  instructions: string | null
  hours: string | null
}

export interface PickupPointAvailability extends PickupPoint {
  /** true si la sede tiene disponible para todo el carrito (o no aplica desglose). */
  available: boolean
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any

/** Puntos de retiro activos de la tienda. */
export async function listPickupPoints(db: Db): Promise<PickupPoint[]> {
  const { data, error } = await t(db).from('locations')
    .select('id, name, address, city, department, pickup_instructions, pickup_hours')
    .eq('active', true).eq('allows_pickup', true).order('name')
  if (error) return [] // columna ausente (migración pendiente) → sin retiro
  return ((data ?? []) as Array<Record<string, unknown>>).map((r) => ({
    id: r.id as number, name: r.name as string, address: (r.address as string) ?? null,
    city: (r.city as string) ?? null, department: (r.department as string) ?? null,
    instructions: (r.pickup_instructions as string) ?? null, hours: (r.pickup_hours as string) ?? null,
  }))
}

/**
 * ¿Puede la sede cubrir los consumos del carrito? PURO.
 * `needs`: cantidad base por ítem de inventario; `avail`: disponible por (ítem, sede).
 */
export function locationCanFulfill(needs: Array<{ stock_item_id: number; qty_base: number }>, avail: Map<string, number>, locationId: number): boolean {
  return needs.every((n) => (avail.get(`${n.stock_item_id}:${locationId}`) ?? 0) >= n.qty_base)
}

/** Puntos de retiro con disponibilidad del carrito en cada uno. */
export async function pickupAvailability(db: Db, lines: Array<{ variant_id: number; qty: number }>): Promise<PickupPointAvailability[]> {
  const points = await listPickupPoints(db)
  if (!points.length) return []
  const valid = lines.filter((l) => Number.isFinite(l.variant_id) && l.qty > 0)
  const consumptions = await resolveVariantConsumptions(db, valid.map((l) => l.variant_id))
  const needs = planSaleMovements(valid, consumptions)
  if (!needs.length) return points.map((p) => ({ ...p, available: true }))
  const { data } = await t(db).from('stock_item_available').select('stock_item_id, location_id, available')
    .in('stock_item_id', needs.map((n) => n.stock_item_id)).in('location_id', points.map((p) => p.id))
  const avail = new Map<string, number>()
  for (const r of (data ?? []) as Array<{ stock_item_id: number; location_id: number; available: number | string }>) {
    const k = `${r.stock_item_id}:${r.location_id}`
    avail.set(k, (avail.get(k) ?? 0) + Number(r.available ?? 0))
  }
  return points.map((p) => ({ ...p, available: locationCanFulfill(needs, avail, p.id) }))
}
