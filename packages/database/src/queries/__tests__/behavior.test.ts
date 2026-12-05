/**
 * HU-136 · eventos de comportamiento: saneamiento, compra confirmada por el
 * servidor (solo pedidos aprobados y recientes) y fusión al iniciar sesión.
 */
import { sanitizeBehaviorEvent, sanitizeSearchQuery, isValidSessionId, recordBehaviorEvents, recordPurchaseEvents, mergeSessionEvents } from '../behavior'

describe('saneamiento (puro)', () => {
  it('lista cerrada; la compra no la declara el navegador', () => {
    expect(sanitizeBehaviorEvent({ type: 'view', productId: 5, categoryId: 2 })).toEqual({ type: 'view', productId: 5, categoryId: 2, quantity: null })
    expect(sanitizeBehaviorEvent({ type: 'purchase', productId: 5 })).toBeNull()
    expect(sanitizeBehaviorEvent({ type: 'hack', productId: 5 })).toBeNull()
    expect(sanitizeBehaviorEvent({ type: 'view', productId: -1 })).toBeNull()
    expect(sanitizeBehaviorEvent({ type: 'add_to_cart', productId: 5, quantity: 5000 })).toMatchObject({ quantity: 999 })
  })
  it('búsquedas sin datos personales', () => {
    expect(sanitizeSearchQuery('  Camiseta   ROJA ')).toBe('camiseta roja')
    expect(sanitizeSearchQuery('ana@correo.com')).toBeNull()
    expect(sanitizeSearchQuery('pedido de 3001234567')).toBeNull()
    expect(sanitizeSearchQuery('cc 1.234.567.890')).toBeNull()
    expect(sanitizeSearchQuery('talla 38')).toBe('talla 38')
  })
  it('id de sesión', () => {
    expect(isValidSessionId('a'.repeat(24))).toBe(true)
    expect(isValidSessionId("x'; drop")).toBe(false)
  })
})

function fakeDb(order: unknown, variants: unknown[] = []) {
  const calls: Array<{ op: string; table: string; rows?: unknown; filters: string[] }> = []
  const from = (table: string) => {
    const c = { op: 'select', table, rows: undefined as unknown, filters: [] as string[] }
    calls.push(c)
    const chain: Record<string, unknown> = {
      select: () => chain, eq: (k: string, v: unknown) => { c.filters.push(`${k}=${v}`); return chain }, in: () => chain, is: (k: string) => { c.filters.push(`${k} is null`); return chain },
      maybeSingle: async () => ({ data: order, error: null }),
      insert: async (rows: unknown) => { c.op = 'insert'; c.rows = rows; return { error: null } },
      upsert: async (rows: unknown) => { c.op = 'upsert'; c.rows = rows; return { error: null } },
      update: (rows: unknown) => { c.op = 'update'; c.rows = rows; return chain },
      then: (res: (v: unknown) => void) => res({ data: variants, error: null }),
    }
    return chain
  }
  return { db: { from } as never, calls }
}

const now = Date.parse('2026-12-04T12:00:00Z')

describe('persistencia', () => {
  it('inserta máximo 10 eventos con sesión y cliente', async () => {
    const { db, calls } = fakeDb(null)
    const n = await recordBehaviorEvents(db, 't1', 's'.repeat(20), null, Array.from({ length: 15 }, () => ({ type: 'view' as const, productId: 1 })))
    expect(n).toBe(10)
    expect((calls[0].rows as unknown[])[0]).toMatchObject({ tenant_id: 't1', event: 'view', customer_id: null })
  })
  it('compra: solo pedido aprobado y reciente; agrupa por producto', async () => {
    const approved = { payment_status: 'approved', created_at: new Date(now - 3600_000).toISOString(), customer_id: 'c1', items: [{ variant_id: 10, qty: 2, price: 100 }, { variant_id: 11, qty: 1, price: 50 }] }
    const { db, calls } = fakeDb(approved, [{ id: 10, product_id: 7 }, { id: 11, product_id: 7 }])
    expect(await recordPurchaseEvents(db, 't1', 's'.repeat(20), 'ORD-1', now)).toBe(1)
    const up = calls.find((c) => c.op === 'upsert')!
    expect(up.rows).toEqual([expect.objectContaining({ event: 'purchase', product_id: 7, quantity: 3, value: 250, ref: 'ORD-1', customer_id: 'c1' })])
    expect(await recordPurchaseEvents(fakeDb({ ...approved, payment_status: 'pending' }).db, 't1', 's'.repeat(20), 'ORD-1', now)).toBe(0)
    expect(await recordPurchaseEvents(fakeDb({ ...approved, created_at: new Date(now - 3 * 86400_000).toISOString() }).db, 't1', 's'.repeat(20), 'ORD-1', now)).toBe(0)
    expect(await recordPurchaseEvents(fakeDb(null).db, 't1', 's'.repeat(20), 'ORD-X', now)).toBe(0)
  })
  it('fusión: solo eventos anónimos de esa sesión y tienda', async () => {
    const { db, calls } = fakeDb(null)
    await mergeSessionEvents(db, 't1', 'sid-123456789012345', 'c1')
    expect(calls[0]).toMatchObject({ op: 'update', rows: { customer_id: 'c1' } })
    expect(calls[0].filters).toEqual(['tenant_id=t1', 'session_id=sid-123456789012345', 'customer_id is null'])
  })
})
