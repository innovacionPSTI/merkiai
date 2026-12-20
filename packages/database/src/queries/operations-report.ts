/**
 * queries/operations-report.ts — Reportes/tableros de operaciones (HU-409, E24).
 *
 * `summarizeInventory` y `summarizeMovements` son **puros** (sin BD): agregan las
 * proyecciones del ledger (disponible + costo) y el libro de movimientos en
 * resúmenes para el tablero. Las funciones de BD cargan los datos reusando las
 * queries existentes (stock items, disponible, costo, movimientos) y delegan en
 * los helpers puros. Alertas (AC-3) se tratan en una fase posterior.
 */
import type { Db } from '../client'
import { listStockItems } from './stock-items'
import { getAvailableMap } from './stock-movements'
import { getItemCostMap } from './costing'
import { inventoryValue } from './costing'
import { objectsToCsv } from '../lib/product-import'

/* ───────────────────────────── Tipos ──────────────────────────────────────── */

export interface InventoryClassStat {
  item_class: string
  count: number
  value: number   // valor a costo (Σ disponible_base × costo_unitario)
}

export interface InventorySummary {
  totalItems: number
  sellableItems: number
  totalValue: number
  withoutCost: number           // ítems con disponible pero sin costo conocido
  byClass: InventoryClassStat[]
}

export interface MovementLite {
  movement_type: string
  qty_base: number | string
  unit_cost?: number | null
  created_at?: string
}

export interface MovementTypeStat {
  movement_type: string
  count: number
  qtyIn: number     // Σ qty_base de entradas (qty_base > 0)
  qtyOut: number    // Σ |qty_base| de salidas (qty_base < 0)
  valueIn: number   // Σ unit_cost × qty_base de entradas con costo
}

export interface MovementsSummary {
  from: string | null
  total: number
  byType: MovementTypeStat[]
}

/* ───────────────────────────── Puros ──────────────────────────────────────── */

interface ItemLite { id: number; item_class: string; sellable: boolean }

/** Resume existencias por clase y su valor a costo (AC-1/AC-2). */
export function summarizeInventory(
  items: ItemLite[],
  availableMap: Record<number, number>,
  costMap: Record<number, number | null>,
): InventorySummary {
  const classes = new Map<string, InventoryClassStat>()
  let totalValue = 0
  let sellableItems = 0
  let withoutCost = 0

  for (const it of items) {
    const available = availableMap[it.id] ?? 0
    const cost = costMap[it.id] ?? null
    const value = inventoryValue(available, cost)
    totalValue += value
    if (it.sellable) sellableItems += 1
    if (available !== 0 && cost == null) withoutCost += 1

    const stat = classes.get(it.item_class) ?? { item_class: it.item_class, count: 0, value: 0 }
    stat.count += 1
    stat.value += value
    classes.set(it.item_class, stat)
  }

  return {
    totalItems: items.length,
    sellableItems,
    totalValue: Math.round(totalValue * 100) / 100,
    withoutCost,
    byClass: [...classes.values()]
      .map((s) => ({ ...s, value: Math.round(s.value * 100) / 100 }))
      .sort((a, b) => b.value - a.value),
  }
}

/** Resume el libro de movimientos por tipo (conteo, entradas/salidas, valor). */
export function summarizeMovements(movs: MovementLite[], from: string | null = null): MovementsSummary {
  const types = new Map<string, MovementTypeStat>()
  for (const m of movs) {
    const qb = Number(m.qty_base ?? 0)
    const stat = types.get(m.movement_type) ?? { movement_type: m.movement_type, count: 0, qtyIn: 0, qtyOut: 0, valueIn: 0 }
    stat.count += 1
    if (qb >= 0) {
      stat.qtyIn += qb
      if (m.unit_cost != null) stat.valueIn += m.unit_cost * qb
    } else {
      stat.qtyOut += -qb
    }
    types.set(m.movement_type, stat)
  }
  const round = (n: number) => Math.round(n * 1e6) / 1e6
  return {
    from,
    total: movs.length,
    byType: [...types.values()]
      .map((s) => ({ ...s, qtyIn: round(s.qtyIn), qtyOut: round(s.qtyOut), valueIn: Math.round(s.valueIn * 100) / 100 }))
      .sort((a, b) => b.count - a.count),
  }
}

/* ───────────────────────────── BD ─────────────────────────────────────────── */

/** Resumen de inventario a partir del catálogo activo + proyecciones del ledger. */
export async function inventorySummary(db: Db): Promise<InventorySummary> {
  const items = await listStockItems(db, { activeOnly: true })
  const ids = items.map((i) => i.id)
  const [availableMap, costMap] = await Promise.all([getAvailableMap(db, ids), getItemCostMap(db, ids)])
  return summarizeInventory(
    items.map((i) => ({ id: i.id, item_class: i.item_class, sellable: i.sellable })),
    availableMap,
    costMap,
  )
}

/** Resumen de movimientos del libro desde una fecha (inclusive). */
export async function movementsSummarySince(db: Db, fromISO: string): Promise<MovementsSummary> {
  const { data, error } = await db
    .from('stock_movements')
    .select('movement_type, qty_base, unit_cost, created_at')
    .gte('created_at', fromISO)
  if (error) throw error
  return summarizeMovements((data ?? []) as unknown as MovementLite[], fromISO)
}

/* ───────────────────────────── Exportes CSV (HU-409 AC-1) ──────────────────── */

export interface InventoryValuationRow {
  key: string
  name: string
  item_class: string
  available: number
  unit_cost: number | null
  value: number
}

/** Valorización por ítem: disponible × costo unitario (a partir del ledger). */
export async function inventoryValuationRows(db: Db): Promise<InventoryValuationRow[]> {
  const items = await listStockItems(db, { activeOnly: true })
  const ids = items.map((i) => i.id)
  const [availableMap, costMap] = await Promise.all([getAvailableMap(db, ids), getItemCostMap(db, ids)])
  return items
    .map((i) => {
      const available = availableMap[i.id] ?? 0
      const unit_cost = costMap[i.id] ?? null
      return { key: i.key, name: i.name, item_class: i.item_class, available, unit_cost, value: inventoryValue(available, unit_cost) }
    })
    .sort((a, b) => b.value - a.value)
}

/** CSV de valorización de inventario (puro). */
export function inventoryValuationToCsv(rows: InventoryValuationRow[]): string {
  const headers = ['clave', 'nombre', 'clase', 'disponible', 'costo_unitario', 'valor']
  return objectsToCsv(headers, rows.map((r) => ({
    clave: r.key, nombre: r.name, clase: r.item_class,
    disponible: r.available, costo_unitario: r.unit_cost ?? '',
    valor: Math.round(r.value * 100) / 100,
  })))
}

/** CSV del resumen de movimientos por tipo (puro). */
export function movementsSummaryToCsv(summary: MovementsSummary): string {
  const headers = ['tipo', 'movimientos', 'entradas', 'salidas', 'valor_entradas']
  return objectsToCsv(headers, summary.byType.map((t) => ({
    tipo: t.movement_type, movimientos: t.count, entradas: t.qtyIn, salidas: t.qtyOut, valor_entradas: t.valueIn,
  })))
}

export interface KardexRow {
  created_at: string
  movement_type: string
  direction: string
  qty: number | string
  uom_id?: number | null
  reason?: string | null
  ref_type?: string | null
  ref_id?: string | null
}

/** CSV del kardex (historial de movimientos) de un ítem (puro). */
export function kardexToCsv(rows: KardexRow[], uomCode: Record<number, string> = {}): string {
  const headers = ['fecha', 'tipo', 'direccion', 'cantidad', 'unidad', 'motivo', 'referencia']
  return objectsToCsv(headers, rows.map((r) => ({
    fecha: r.created_at,
    tipo: r.movement_type,
    direccion: r.direction,
    cantidad: Number(r.qty),
    unidad: r.uom_id != null ? (uomCode[r.uom_id] ?? '') : '',
    motivo: r.reason ?? '',
    referencia: r.ref_type ? `${r.ref_type} ${r.ref_id ?? ''}`.trim() : '',
  })))
}

export interface PurchaseRow {
  id: number
  reference?: string | null
  status: string
  supplier_id?: number | null
  received_at?: string | null
}

/** CSV del registro de compras (puro). */
export function purchasesToCsv(rows: PurchaseRow[], supplierName: Record<number, string> = {}): string {
  const headers = ['id', 'referencia', 'estado', 'proveedor', 'recibida_en']
  return objectsToCsv(headers, rows.map((r) => ({
    id: r.id,
    referencia: r.reference ?? '',
    estado: r.status,
    proveedor: r.supplier_id != null ? (supplierName[r.supplier_id] ?? '') : '',
    recibida_en: r.received_at ?? '',
  })))
}

export interface ProductionOrderRow {
  id: number
  output_stock_item_id: number
  planned_qty: number
  produced_qty?: number | null
  status: string
  completed_at?: string | null
}

/** CSV de las órdenes de producción (puro). */
export function productionOrdersToCsv(rows: ProductionOrderRow[], itemName: Record<number, string> = {}): string {
  const headers = ['id', 'producto', 'planificado', 'producido', 'estado', 'completada_en']
  return objectsToCsv(headers, rows.map((r) => ({
    id: r.id,
    producto: itemName[r.output_stock_item_id] ?? '',
    planificado: r.planned_qty,
    producido: r.produced_qty ?? '',
    estado: r.status,
    completada_en: r.completed_at ?? '',
  })))
}

// ── HU-183 · inventario por sede ────────────────────────────────────────────

export interface LocationInventoryRow {
  key: string; name: string; item_class: string; reorder_point: number | null
  /** Disponible por sede (id → cantidad); `null` = sin sede asignada. */
  byLocation: Record<string, number>
  total: number
  /** Sedes donde está bajo el punto de reorden (o agotado). */
  low: string[]
}
export interface LocationInventoryFilter { location?: string | null; itemClass?: string | null; q?: string | null; onlyLow?: boolean }

/**
 * Matriz ítem × sede a partir de la proyección del libro. Una sede está «baja»
 * si su disponible es ≤ 0 o menor al punto de reorden. Filtra por sede, clase,
 * texto (nombre o clave) y solo bajos. PURA.
 */
export function buildLocationInventory(
  items: Array<{ id: number; key: string; name: string; item_class: string; reorder_point?: number | null }>,
  rows: Array<{ stock_item_id: number; location_id: number | null; available: number | string | null }>,
  filter: LocationInventoryFilter = {},
): LocationInventoryRow[] {
  const per = new Map<number, Record<string, number>>()
  for (const r of rows) {
    const k = r.location_id == null ? 'none' : String(r.location_id)
    const m = per.get(r.stock_item_id) ?? {}
    m[k] = Math.round(((m[k] ?? 0) + Number(r.available ?? 0)) * 1000) / 1000
    per.set(r.stock_item_id, m)
  }
  const q = (filter.q ?? '').trim().toLowerCase()
  const out: LocationInventoryRow[] = []
  for (const i of items) {
    if (filter.itemClass && i.item_class !== filter.itemClass) continue
    if (q && !i.name.toLowerCase().includes(q) && !i.key.toLowerCase().includes(q)) continue
    const byLocation = per.get(i.id) ?? {}
    const rp = i.reorder_point ?? null
    const low = Object.entries(byLocation).filter(([k, v]) => k !== 'none' && (v <= 0 || (rp != null && v < rp))).map(([k]) => k)
    if (filter.location && !(filter.location in byLocation)) continue
    if (filter.onlyLow && !(filter.location ? low.includes(filter.location) : low.length)) continue
    const total = Math.round(Object.values(byLocation).reduce((n, v) => n + v, 0) * 1000) / 1000
    out.push({ key: i.key, name: i.name, item_class: i.item_class, reorder_point: rp, byLocation, total, low })
  }
  return out.sort((a, b) => b.low.length - a.low.length || a.name.localeCompare(b.name))
}

export async function inventoryByLocation(db: Db, filter: LocationInventoryFilter = {}): Promise<LocationInventoryRow[]> {
  const items = await listStockItems(db, { activeOnly: true })
  if (!items.length) return []
  const rows: Array<{ stock_item_id: number; location_id: number | null; available: number | string | null }> = []
  const ids = items.map((i) => i.id)
  for (let k = 0; k < ids.length; k += 500) {
    const { data } = await db.from('stock_item_available').select('stock_item_id, location_id, available').in('stock_item_id', ids.slice(k, k + 500))
    rows.push(...((data ?? []) as typeof rows))
  }
  return buildLocationInventory(items.map((i) => ({ id: i.id, key: i.key, name: i.name, item_class: i.item_class, reorder_point: i.reorder_point ?? null })), rows, filter)
}

/** CSV del inventario por sede: una columna por sede + total + sedes bajas (puro). */
export function locationInventoryToCsv(rows: LocationInventoryRow[], locations: Array<{ id: number; name: string }>): string {
  const cols = locations.map((l) => ({ id: String(l.id), header: `sede_${l.name}` }))
  const headers = ['clave', 'nombre', 'clase', 'punto_reorden', ...cols.map((c) => c.header), 'sin_sede', 'total', 'sedes_bajas']
  const name = new Map(locations.map((l) => [String(l.id), l.name]))
  return objectsToCsv(headers, rows.map((r) => ({
    clave: r.key, nombre: r.name, clase: r.item_class, punto_reorden: r.reorder_point ?? '',
    ...Object.fromEntries(cols.map((c) => [c.header, r.byLocation[c.id] ?? 0])),
    sin_sede: r.byLocation.none ?? 0, total: r.total, sedes_bajas: r.low.map((k) => name.get(k) ?? k).join(' | '),
  })))
}
