/**
 * HU-179 · asignación única de sede + movimiento del ledger al reasignar,
 * contra una BD en memoria mínima (chainable estilo PostgREST).
 */
import { ensureFulfillmentLocation, reassignFulfillmentLocation, decideShipOriginForCart } from '../fulfillment-routing'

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
  // Emula la RPC ledger_append (e17/87): idempotencia + control de negativo por (ítem, sede).
  const rpc = async (name: string, args: { p_row: Row; p_allow_negative: boolean }) => {
    if (name !== 'ledger_append') return { data: null, error: { code: 'PGRST202', message: 'no rpc' } }
    const mv = (tables.stock_movements ??= [])
    const r = args.p_row
    const dup = mv.find((m) => m.op_key === r.op_key)
    const avail = mv.filter((m) => m.stock_item_id === r.stock_item_id && m.location_id === r.location_id).reduce((a, m) => a + Number(m.qty_base), base0(r))
    if (dup) return { data: [{ id: dup.id, status: 'deduped', available_after: avail }], error: null }
    if (Number(r.qty_base) < 0 && !args.p_allow_negative && avail + Number(r.qty_base) < 0) return { data: [{ id: null, status: 'insufficient', available_after: avail }], error: null }
    const row = { id: nextId++, ...r }
    mv.push(row)
    return { data: [{ id: row.id, status: 'applied', available_after: avail + Number(r.qty_base) }], error: null }
  }
  // Saldo inicial de la sede tomado de la proyección sembrada en el test.
  const base0 = (r: Row) => Number((tables.stock_item_available ?? []).find((a) => a.stock_item_id === r.stock_item_id && a.location_id === r.location_id)?.available ?? 0)
  return { from, rpc } as never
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
    expect(moves).toEqual([['sale', 1, 2], ['return', 2, 2]])
    expect(tables.orders[0]).toMatchObject({ fulfillment_location_id: 1, fulfillment_routing: 'manual' })
  })

  it('sede sin stock suficiente → 409 insufficient sin mover nada; con force se mueve', async () => {
    const tables = base()
    tables.stock_item_available[0].available = 1 // sede 1 solo tiene 1 (el pedido pide 2)
    const db = fakeDb(tables)
    await ensureFulfillmentLocation(db, 'O1')
    expect(await reassignFulfillmentLocation(db, 'O1', 1)).toMatchObject({ ok: false, status: 409, code: 'insufficient' })
    expect(tables.stock_movements).toHaveLength(0)
    expect(tables.orders[0].fulfillment_location_id).toBe(2)
    expect(await reassignFulfillmentLocation(db, 'O1', 1, { force: true })).toEqual({ ok: true, moved: 1 })
  })

  it('AC-3 · cotización: el carrito se cotiza desde la sede que lo despacharía (sin asignar nada)', async () => {
    const tables = base()
    tables.locations[1] = { ...tables.locations[1], address: 'Cra 50 # 10-20', postal_code: null, phone: null } as never
    const o = await decideShipOriginForCart(fakeDb(tables), [{ variant_id: 1, qty: 2 }], { city: 'Medellín', department: 'Antioquia' })
    expect(o).toMatchObject({ locationId: 2, city: 'Medellín', street: 'Cra 50 # 10-20' })
    expect(tables.orders[0].fulfillment_location_id).toBeNull()
  })

  it('con guía no se puede reasignar', async () => {
    const tables = base()
    tables.orders[0].tracking_number = 'TRK1' as never
    const r = await reassignFulfillmentLocation(fakeDb(tables), 'O1', 2)
    expect(r).toMatchObject({ ok: false, status: 409 })
  })
})
