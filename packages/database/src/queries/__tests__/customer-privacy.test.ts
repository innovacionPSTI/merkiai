import { anonymizedEmail, isAnonymized, isEraseConfirmed, exportCustomerData, eraseCustomerData } from '../customer-privacy'

function fakeDb(fail: string[] = []) {
  const calls: Array<{ table: string; op: string; arg?: unknown; filters: string[] }> = []
  return {
    calls,
    db: {
      from: (table: string) => {
        const c = { table, op: 'select', arg: undefined as unknown, filters: [] as string[] }
        calls.push(c)
        const q: Record<string, unknown> = {
          select: () => q, order: () => q, limit: () => q,
          eq: (k: string, v: unknown) => { c.filters.push(`${k}=${v}`); return q },
          delete: () => { c.op = 'delete'; return q },
          update: (v: unknown) => { c.op = 'update'; c.arg = v; return q },
          then: (res: (v: unknown) => void) => res(fail.includes(table) ? { data: null, error: { message: 'boom' } } : { data: table === 'customers' && c.op === 'select' ? [{ id: 'c1', email: 'ana@example.com' }] : [], error: null }),
        }
        return q
      },
    } as never,
  }
}

describe('HU-151 · derechos del titular', () => {
  it('correo anonimizado no enrutable y reconocible', () => {
    const e = anonymizedEmail('3f2a-11')
    expect(e).toBe('borrado+3f2a-11@anonimo.invalid')
    expect(isAnonymized(e)).toBe(true)
    expect(isAnonymized('ana@example.com')).toBe(false)
  })

  it('confirmación explícita', () => {
    expect(isEraseConfirmed('eliminar ')).toBe(true)
    expect(isEraseConfirmed('si')).toBe(false)
    expect(isEraseConfirmed(undefined)).toBe(false)
  })

  it('exporta todas las secciones y tolera tablas ausentes', async () => {
    const { db } = fakeDb(['store_credit_ledger'])
    const out = await exportCustomerData(db, 'c1', 'Ana@Example.com', new Date('2026-11-28T00:00:00Z'))
    expect(out).toMatchObject({ kind: 'merkiai.customer-data', version: 1, customer: { id: 'c1' }, store_credit: [] })
    expect(Object.keys(out)).toEqual(expect.arrayContaining(['addresses', 'orders', 'wishlist', 'reviews', 'newsletter', 'abandoned_carts']))
  })

  it('borra lo personal, anonimiza cliente y reseñas y NO toca pedidos ni saldo', async () => {
    const { db, calls } = fakeDb(['newsletter_subscribers'])
    const res = await eraseCustomerData(db, 'c1', 'Ana@Example.com')
    const touched = calls.map((c) => `${c.op}:${c.table}`)
    expect(touched).toEqual(expect.arrayContaining([
      'delete:customer_addresses', 'delete:wishlist_items', 'delete:cart_items', 'delete:stock_notifications',
      'delete:newsletter_subscribers', 'delete:abandoned_carts', 'delete:customer_consents', 'update:product_reviews', 'update:customers',
    ]))
    expect(touched.some((x) => x.endsWith(':orders') || x.endsWith(':store_credit_ledger'))).toBe(false)
    expect(calls.find((c) => c.table === 'stock_notifications')?.filters).toEqual(['email=ana@example.com'])
    expect(calls.find((c) => c.table === 'customers')?.arg).toMatchObject({ email: 'borrado+c1@anonimo.invalid', name: null, phone: null, stack_id: null })
    expect(res.find((r) => r.step === 'newsletter')).toMatchObject({ ok: false })
    expect(res.filter((r) => r.ok).length).toBe(10)
    expect(res.find((r) => r.step === 'behavior_events')).toMatchObject({ ok: true })
  })
})
