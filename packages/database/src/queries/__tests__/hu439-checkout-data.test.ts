/**
 * HU-439 · funciones de datos movidas desde las apps (pagos/pedidos/checkout).
 * Verifican la consulta armada (tabla, filtros, modo single/maybeSingle).
 */
import {
  findOrderByNumber, updateOrderByNumber, patchOrderByNumber,
  findCustomerIdForUser, saveCheckoutAddressIfNew, isSafeShipmentRef, findOrderTenantByShipment, subscribeNewsletter, sanitizeSearchTerm, listAdminOrders, getVariantPrices, getVariantPricesWithCategory,
} from '../index'
import type { Db } from '../../client'

type Call = { table: string; ops: Array<[string, unknown[]]> }

/** Cliente falso: registra la cadena y resuelve con la respuesta de `reply(table, ops)`. */
function fakeDb(reply: (c: Call) => { data?: unknown; error?: unknown }) {
  const calls: Call[] = []
  const db = {
    from(table: string) {
      const call: Call = { table, ops: [] }
      calls.push(call)
      const chain: Record<string, unknown> = {}
      const done = () => Promise.resolve({ data: null, error: null, ...reply(call) })
      for (const op of ['select', 'eq', 'in', 'order', 'update', 'insert', 'delete', 'or', 'upsert', 'limit', 'range', 'not', 'lt']) {
        chain[op] = (...args: unknown[]) => { call.ops.push([op, args]); return chain }
      }
      chain.single = () => { call.ops.push(['single', []]); return done() }
      chain.maybeSingle = () => { call.ops.push(['maybeSingle', []]); return done() }
      chain.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => done().then(res, rej)
      return chain
    },
  }
  return { db: db as unknown as Db, calls }
}

const opNames = (c: Call) => c.ops.map(([o]) => o)

describe('HU-439 · pedidos por número', () => {
  it('findOrderByNumber: columnas, tenant y single cuando required', async () => {
    const { db, calls } = fakeDb(() => ({ data: { total: 10 } }))
    const r = await findOrderByNumber('ORD-1', db, { columns: 'total', tenantId: 't1', required: true })
    expect(r.data).toEqual({ total: 10 })
    expect(calls[0].table).toBe('orders')
    expect(calls[0].ops).toEqual([
      ['select', ['total']], ['eq', ['order_number', 'ORD-1']], ['eq', ['tenant_id', 't1']], ['single', []],
    ])
  })

  it('findOrderByNumber: por defecto `*` y maybeSingle sin filtro de tenant', async () => {
    const { db, calls } = fakeDb(() => ({}))
    const r = await findOrderByNumber('ORD-2', db)
    expect(r.data).toBeNull()
    expect(calls[0].ops).toEqual([['select', ['*']], ['eq', ['order_number', 'ORD-2']], ['maybeSingle', []]])
  })

  it('updateOrderByNumber devuelve la fila; patchOrderByNumber solo el error', async () => {
    const { db, calls } = fakeDb(() => ({ data: { id: 1 } }))
    const u = await updateOrderByNumber('ORD-3', { payment_status: 'approved' }, db)
    expect(u.data).toEqual({ id: 1 })
    expect(opNames(calls[0])).toEqual(['update', 'eq', 'select', 'maybeSingle'])
    const p = await patchOrderByNumber('ORD-3', { status: 'processing' }, db, { tenantId: 't' })
    expect(p.error).toBeNull()
    expect(opNames(calls[1])).toEqual(['update', 'eq', 'eq'])
  })
})

describe('HU-439 · cliente y direcciones del checkout', () => {
  it('findCustomerIdForUser cae al email si no hay vínculo por stack_id', async () => {
    const { db, calls } = fakeDb((c) => ({ data: c.ops.some(([o, a]) => o === 'eq' && a[0] === 'email') ? { id: 'c-1' } : null }))
    await expect(findCustomerIdForUser({ stackId: 's', email: 'a@b.co' }, db, 't')).resolves.toBe('c-1')
    expect(calls).toHaveLength(2)
  })

  it('saveCheckoutAddressIfNew no duplica una dirección existente', async () => {
    const { db, calls } = fakeDb((c) => ({ data: c.ops.some(([o, a]) => o === 'eq' && a[0] === 'address') ? { id: 'a-1' } : null }))
    await expect(saveCheckoutAddressIfNew('c-1', 't', { name: 'N', phone: null, address: 'Calle 1', city: 'X', department: null, postal_code: null }, db)).resolves.toBe(false)
    expect(calls).toHaveLength(1)
  })

  it('saveCheckoutAddressIfNew inserta como default si el cliente no tiene una', async () => {
    const { db, calls } = fakeDb(() => ({ data: null }))
    await expect(saveCheckoutAddressIfNew('c-1', 't', { name: 'N', phone: null, address: 'Calle 1', city: 'X', department: null, postal_code: null }, db)).resolves.toBe(true)
    const insert = calls[2].ops.find(([o]) => o === 'insert')![1][0] as Record<string, unknown>
    expect(insert).toMatchObject({ customer_id: 'c-1', tenant_id: 't', is_default: true, country: 'CO' })
  })
})

describe('HU-439 · precios de variantes', () => {
  it('sin ids no consulta', async () => {
    const { db, calls } = fakeDb(() => ({}))
    await expect(getVariantPrices([], db)).resolves.toEqual([])
    expect(calls).toHaveLength(0)
  })

  it('aplana la categoría del producto', async () => {
    const { db } = fakeDb(() => ({ data: [{ id: 1, price: 100, product_id: 9, products: [{ category_id: 3 }] }] }))
    await expect(getVariantPricesWithCategory([1], db)).resolves.toEqual([{ id: 1, price: 100, product_id: 9, category_id: 3 }])
  })
})

describe('HU-439 · envíos y newsletter', () => {
  it('isSafeShipmentRef rechaza caracteres que inyectarían filtros', () => {
    expect(isSafeShipmentRef({ shipmentId: 'abc-123' })).toBe(true)
    expect(isSafeShipmentRef({ shipmentId: 'x,tenant_id.neq.y' })).toBe(false)
    expect(isSafeShipmentRef({ trackingNumber: 'TRK_1' })).toBe(true)
  })

  it('findOrderTenantByShipment usa id genérico + legacy', async () => {
    const { db, calls } = fakeDb(() => ({ data: { tenant_id: 't9' } }))
    await expect(findOrderTenantByShipment({ shipmentId: 's1' }, db)).resolves.toBe('t9')
    expect(calls[0].ops).toContainEqual(['or', ['shipment_external_id.eq.s1,skydropx_shipment_id.eq.s1']])
    await expect(findOrderTenantByShipment({ shipmentId: 'a,b' }, db)).rejects.toThrow()
  })

  it('subscribeNewsletter informa si ya estaba activo', async () => {
    const { db } = fakeDb((c) => ({ data: c.ops.some(([o]) => o === 'select') ? { active: true } : null }))
    await expect(subscribeNewsletter('t', 'a@b.co', db)).resolves.toEqual({ wasAlreadyActive: true })
  })
})

describe('HU-439 · pedidos del panel', () => {
  it('sanitizeSearchTerm elimina caracteres de control del filtro', () => {
    expect(sanitizeSearchTerm(' ana,status.eq.x (y)% ')).toBe('ana status.eq.x y')
  })

  it('listAdminOrders aplica estado, búsqueda segura y paginación', async () => {
    const { db, calls } = fakeDb(() => ({ data: [], count: 0 } as never))
    await listAdminOrders(db, { status: 'paid', q: 'ana,x', offset: 20, limit: 20 })
    expect(calls[0].ops).toContainEqual(['range', [20, 39]])
    expect(calls[0].ops).toContainEqual(['eq', ['status', 'paid']])
    expect(calls[0].ops).toContainEqual(['or', ['order_number.ilike.%ana x%,customer_name.ilike.%ana x%,customer_email.ilike.%ana x%']])
  })
})
