/**
 * queries/stock-movements.ts — Libro de movimientos de inventario (HU-401, E24).
 *
 * `buildMovementRow` es **puro** (sin BD): resuelve la dirección del movimiento,
 * convierte a la unidad base y calcula la cantidad **con signo** (`qty_base`) que
 * el libro suma para proyectar el disponible. Las funciones de BD anexan al libro
 * (append-only, idempotente por `op_key`) y leen la proyección `stock_item_available`.
 */
import type { Db } from '../client'
import { toBase } from './uom'

export const MOVEMENT_TYPES = [
  'purchase', 'production_consume', 'production_output',
  'sale', 'waste', 'adjustment', 'transfer', 'sample', 'return',
  // E27 · apartado: la reserva baja el disponible sin vender; la liberación lo devuelve.
  'reserve', 'release',
] as const
export type MovementType = (typeof MOVEMENT_TYPES)[number]
export type MovementDirection = 'in' | 'out'

export function isMovementType(v: unknown): v is MovementType {
  return typeof v === 'string' && (MOVEMENT_TYPES as readonly string[]).includes(v)
}

/**
 * Dirección natural de cada tipo. `adjustment` y `transfer` NO la tienen (una
 * leg puede entrar o salir), así que el llamador debe especificarla → `null`.
 */
export function defaultDirection(type: MovementType): MovementDirection | null {
  switch (type) {
    case 'purchase':
    case 'production_output':
    case 'return':
    case 'release':
      return 'in'
    case 'sale':
    case 'production_consume':
    case 'waste':
    case 'sample':
    case 'reserve':
      return 'out'
    case 'adjustment':
    case 'transfer':
      return null
  }
}

export interface MovementInput {
  tenant_id?: string
  stock_item_id: number
  location_id?: number | null
  movement_type: MovementType
  direction?: MovementDirection          // requerido para adjustment/transfer
  qty: number                            // cantidad positiva (en la unidad dada)
  uom_id?: number | null
  uom_factor?: number                    // factor a unidad base (default 1)
  reason?: string | null
  ref_type?: string | null
  ref_id?: string | null
  op_key?: string | null
  created_by?: string | null
  /** Costo por **unidad base** (solo entradas con costo: compra/producción). */
  unit_cost?: number | null
}

export interface MovementRow {
  tenant_id?: string
  stock_item_id: number
  location_id: number | null
  movement_type: MovementType
  direction: MovementDirection
  qty: number
  uom_id: number | null
  qty_base: number
  reason: string | null
  ref_type: string | null
  ref_id: string | null
  op_key: string | null
  created_by: string | null
  unit_cost: number | null
}

/**
 * Construye la fila a insertar (pura). Lanza si falta la dirección en un tipo que
 * la exige, o si la cantidad no es positiva.
 */
export function buildMovementRow(input: MovementInput): MovementRow {
  if (!isMovementType(input.movement_type)) throw new Error(`[ledger] tipo inválido: ${input.movement_type}`)
  if (!(input.qty > 0)) throw new Error('[ledger] qty debe ser > 0')
  const direction = input.direction ?? defaultDirection(input.movement_type)
  if (!direction) throw new Error(`[ledger] ${input.movement_type} requiere direction ('in'|'out')`)
  const base = toBase(input.qty, input.uom_factor ?? 1)
  const qty_base = direction === 'in' ? base : -base
  return {
    tenant_id: input.tenant_id,
    stock_item_id: input.stock_item_id,
    location_id: input.location_id ?? null,
    movement_type: input.movement_type,
    direction,
    qty: input.qty,
    uom_id: input.uom_id ?? null,
    qty_base,
    reason: input.reason ?? null,
    ref_type: input.ref_type ?? null,
    ref_id: input.ref_id ?? null,
    op_key: input.op_key ?? null,
    created_by: input.created_by ?? null,
    unit_cost: input.unit_cost ?? null,
  }
}

/* ───────────────────────────── BD (append-only) ───────────────────────────── */

/**
 * Anexa un movimiento al libro. **Idempotente** por `op_key`: si ya existe uno
 * con esa clave (por tenant), devuelve el existente sin duplicar.
 */
export async function recordMovement(db: Db, input: MovementInput): Promise<{ id: number; deduped: boolean }> {
  const row = buildMovementRow(input)
  if (row.op_key) {
    const { data: existing } = await db
      .from('stock_movements').select('id').eq('op_key', row.op_key).maybeSingle()
    if (existing?.id) return { id: existing.id as number, deduped: true }
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await db.from('stock_movements').insert(row as any).select('id').single()
  if (error) throw error
  return { id: (data as { id: number }).id, deduped: false }
}

export type AppendStatus = 'applied' | 'deduped' | 'insufficient'

/** ¿El error indica que la RPC `ledger_append` aún no existe (migración e17/87 pendiente)? PURO. */
export function isMissingRpc(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false
  return err.code === 'PGRST202' || err.code === '42883' || /ledger_append/.test(err.message ?? '')
}

/**
 * E18 · HU-177 AC-2/AC-4 · Anexa un movimiento de forma **atómica por (ítem,
 * ubicación)** vía la RPC `ledger_append`: candado transaccional, idempotencia por
 * `op_key` y, si `allowNegative` es false, rechaza (`insufficient`) una salida que
 * dejaría la ubicación en negativo. Sin la migración e17/87 cae al anexado simple
 * (`recordMovement`, sin control de negativo) para no romper el flujo.
 */
export async function appendMovement(
  db: Db, input: MovementInput, opts: { allowNegative?: boolean } = {},
): Promise<{ id: number | null; status: AppendStatus; availableAfter: number | null }> {
  const row = buildMovementRow(input)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (db as any).rpc('ledger_append', { p_row: row, p_allow_negative: opts.allowNegative ?? true })
  if (error) {
    if (!isMissingRpc(error)) throw error
    const r = await recordMovement(db, input)
    return { id: r.id, status: r.deduped ? 'deduped' : 'applied', availableAfter: null }
  }
  const out = (Array.isArray(data) ? data[0] : data) as { id: number | null; status: AppendStatus; available_after: number | string | null } | undefined
  return {
    id: out?.id ?? null,
    status: out?.status ?? 'applied',
    availableAfter: out?.available_after == null ? null : Number(out.available_after),
  }
}

/** E18 · HU-177 AC-3 · Disponible agregado por ítem (suma de ubicaciones). */
export async function getAggregateAvailability(db: Db, stockItemIds: number[]): Promise<Map<number, number>> {
  const out = new Map<number, number>()
  if (!stockItemIds.length) return out
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (db as any).from('stock_item_available_total').select('stock_item_id, available').in('stock_item_id', stockItemIds)
  if (error) {
    // Sin la vista (e17/87): agrega desde la proyección por ubicación.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: rows } = await (db as any).from('stock_item_available').select('stock_item_id, available').in('stock_item_id', stockItemIds)
    for (const r of (rows ?? []) as Array<{ stock_item_id: number; available: number | string }>) out.set(r.stock_item_id, (out.get(r.stock_item_id) ?? 0) + Number(r.available ?? 0))
    return out
  }
  for (const r of (data ?? []) as Array<{ stock_item_id: number; available: number | string }>) out.set(r.stock_item_id, Number(r.available ?? 0))
  return out
}

export interface MovementRecord extends MovementRow { id: number; created_at: string }

/** Kardex: historial de movimientos (por ítem y/o referencia). */
export async function listMovements(
  db: Db,
  opts: { stockItemId?: number; refType?: string; refId?: string; limit?: number } = {},
): Promise<MovementRecord[]> {
  let q = db.from('stock_movements').select('*').order('created_at', { ascending: false })
  if (opts.stockItemId != null) q = q.eq('stock_item_id', opts.stockItemId)
  if (opts.refType) q = q.eq('ref_type', opts.refType)
  if (opts.refId) q = q.eq('ref_id', opts.refId)
  if (opts.limit) q = q.limit(opts.limit)
  const { data, error } = await q
  if (error) throw error
  return (data ?? []) as unknown as MovementRecord[]
}

/** Disponible proyectado de un ítem (suma del libro); opcionalmente por ubicación. */
export async function getAvailable(db: Db, stockItemId: number, locationId?: number | null): Promise<number> {
  let q = db.from('stock_item_available').select('available, location_id').eq('stock_item_id', stockItemId)
  if (locationId != null) q = q.eq('location_id', locationId)
  const { data } = await q
  const rows = (data ?? []) as Array<{ available: number | string }>
  return rows.reduce((s, r) => s + Number(r.available ?? 0), 0)
}

/** Disponible de un ítem desglosado por ubicación (E18·HU-176/177). */
export async function getAvailableByLocation(db: Db, stockItemId: number): Promise<Array<{ location_id: number | null; available: number }>> {
  const { data } = await db
    .from('stock_item_available').select('location_id, available').eq('stock_item_id', stockItemId)
  const agg = new Map<number | null, number>()
  for (const r of (data ?? []) as Array<{ location_id: number | null; available: number | string }>) {
    agg.set(r.location_id, (agg.get(r.location_id) ?? 0) + Number(r.available ?? 0))
  }
  return [...agg.entries()].map(([location_id, available]) => ({ location_id, available }))
}

/** Disponible de varios ítems (agregado por ítem, todas las ubicaciones). */
export async function getAvailableMap(db: Db, stockItemIds: number[]): Promise<Record<number, number>> {
  if (!stockItemIds.length) return {}
  const { data } = await db
    .from('stock_item_available').select('stock_item_id, available').in('stock_item_id', stockItemIds)
  const out: Record<number, number> = {}
  for (const r of (data ?? []) as Array<{ stock_item_id: number; available: number | string }>) {
    out[r.stock_item_id] = (out[r.stock_item_id] ?? 0) + Number(r.available ?? 0)
  }
  return out
}
