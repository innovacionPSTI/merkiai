/**
 * HU-179 · asignación única de sede + movimiento del ledger al reasignar,
 * contra una BD en memoria mínima (chainable estilo PostgREST).
 */
import { ensureFulfillmentLocation, reassignFulfillmentLocation } from '../fulfillment-routing'

type Row = Record<string, unknown>
function fakeDb(tables: Record<string, Row[]>) {
  let nextId = 1000
  const from = (table: string) => {
    const rows = (tables[table] ??= [])
    const filters: Array<(r: Row) => boolean> = []
    let op: 'select' | 'update' | 'insert' = 'select'
    let patch: Row = {}
    let inserted: Row | null = null
    const apply = () => {
      const hit = rows.filter((r) => filters.every((f) => f(r)))
      if (op === 'update') hit.forEach((r) => Object.assign(r, patch))
      if (op === 'insert') return [inserted]
      return hit
    }
    const q: Record<string, unknown> = {
      select: () => q, order: () => q, limit: () => q,
      eq: (k: string, v: unknown) => { filters.push((r) => r[k] === v); return q },
      in: (k: string, vs: unknown[]) => { filters.push((r) => vs.includes(r[k])); return q },
      is: (k: string, v: unknown) => { filters.push((r) => (r[k] ?? null) === v); return q },
      update: (p: Row) => { op = 'update'; patch = p; return q },
      insert: (r: Row) => { op = 'insert'; inserted = { id: nextId++, ...r }; rows.push(inserted); return q },
      maybeSingle: async () => ({ data: apply()[0] ?? null, error: null }),
      single: async () => ({ data: apply()[0] ?? null, error: null }),
      then: (res: (v: unknown) => void) => res({ data: apply(), error: null }),
    }
    return q
  }
  return { from } as never
}

const base = () => ({
  orders: [{ order_number: 'O1', tenant_id: 't', items: [{ variant_id: 1, qty: 2 }], fulfillment_method: 'shipping', pickup_location_id: null,
    fulfillment_location_id: null, fulfillment_routing: null, shipping_addr: { city: 'Medellín', department: 'Antioquia' },
    stock_applied: true, stock_restored: false, skydropx_shipment_id: null, tracking_number: null }],
  store_config: [{ fulfillment_routing_mode: 'auto' }],
  locations: [
    { id: 1, name: 'Bogotá', city: 'Bogotá', department: 'Cundinamarca', is_default: true, kind: 'warehouse', ships_orders: true, active: true },
    { id: 2, name: 'Medellín', city: 'Medellín', department: 'Antioquia', is_default: false, kind: 'store', ships_orders: true, active: true },
  ],
  product_variants: [{ id: 1, stock_item_id: 10 }],
  uoms: [], boms: [],
  stock_item_available: [{ stock_item_id: 10, location_id: 1, available: 5 }, { stock_item_id: 10, location_id: 2, available: 5 }],
  stock_movements: [] as Row[],
})

describe('HU-179 · ruteo con BD', () => {
  it('auto: asigna la sede de la ciudad del cliente y no la vuelve a cambiar', async () => {
    const tables = base()
    const db = fakeDb(tables)
    expect(await ensureFulfillmentLocation(db, 'O1')).toEqual({ locationId: 2, routing: 'auto' })
    tables.stock_item_available[1].available = 0 // aunque cambie el stock, la asignación queda fija
    expect((await ensureFulfillmentLocation(db, 'O1'))?.locationId).toBe(2)
    expect(tables.orders[0].fulfillment_routing).toBe('auto')
  })

  it('reasignar un pedido ya descontado mueve la salida en el ledger', async () => {
    const tables = base()
    const db = fakeDb(tables)
    await ensureFulfillmentLocation(db, 'O1')
    const r = await reassignFulfillmentLocation(db, 'O1', 1)
    expect(r).toEqual({ ok: true, moved: 1 })
    const moves = tables.stock_movements.map((m) => [m.movement_type, m.location_id, m.qty])
    expect(moves).toEqual([['return', 2, 2], ['sale', 1, 2]])
    expect(tables.orders[0]).toMatchObject({ fulfillment_location_id: 1, fulfillment_routing: 'manual' })
  })

  it('con guía no se puede reasignar', async () => {
    const tables = base()
    tables.orders[0].tracking_number = 'TRK1' as never
    const r = await reassignFulfillmentLocation(fakeDb(tables), 'O1', 2)
    expect(r).toMatchObject({ ok: false, status: 409 })
  })
})
