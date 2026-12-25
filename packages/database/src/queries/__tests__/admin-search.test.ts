import { adminQuickSearch, quickSearchTerm } from '../admin-search'
import type { Db } from '../../client'

function fakeDb(data: Record<string, unknown[]>) {
  const calls: Array<{ table: string; filters: string[] }> = []
  const db = {
    from(table: string) {
      const c = { table, filters: [] as string[] }; calls.push(c)
      const q = {
        select: () => q, order: () => q, limit: () => q,
        eq: (k: string, v: unknown) => { c.filters.push(`${k}=${v}`); return q },
        ilike: (k: string, v: unknown) => { c.filters.push(`${k}~${v}`); return q },
        or: (v: string) => { c.filters.push(`or:${v}`); return q },
        then: (res: (v: unknown) => unknown) => Promise.resolve({ data: data[table] ?? [], error: null }).then(res),
      }
      return q
    },
  }
  return { db: db as unknown as Db, calls }
}

const all = { orders: true, customers: true, products: true }

describe('HU-530 · búsqueda rápida del panel', () => {
  it('limpia el término y exige 2 caracteres', () => {
    expect(quickSearchTerm(' a ')).toBeNull()
    expect(quickSearchTerm('ana,(x)%')).toBe('ana x')
    expect(quickSearchTerm(42)).toBeNull()
  })
  it('consulta solo lo permitido y siempre por tenant', async () => {
    const { db, calls } = fakeDb({ orders: [{ id: 1, order_number: 'MK-1001' }], products: [{ id: 'p1', name: 'Café' }] })
    const r = await adminQuickSearch(db, 't1', '#MK-10', { orders: true, customers: false, products: true })
    expect(calls.map((c) => c.table)).toEqual(['orders', 'products'])
    expect(calls.every((c) => c.filters.includes('tenant_id=t1'))).toBe(true)
    expect(calls[0].filters).toContain('order_number~%MK-10%')
    expect(r.orders).toHaveLength(1)
    expect(r.customers).toEqual([])
  })
  it('clientes desde 3 caracteres, sin cuentas anonimizadas', async () => {
    const { db, calls } = fakeDb({ customers: [{ email: 'ana@x.co', name: 'Ana' }, { email: 'borrado+1@anonimo.invalid', name: null }] })
    expect((await adminQuickSearch(db, 't1', 'an', all)).customers).toEqual([])
    const r = await adminQuickSearch(db, 't1', 'ana', all)
    expect(r.customers).toEqual([{ email: 'ana@x.co', name: 'Ana' }])
    expect(calls.find((c) => c.table === 'customers' && c.filters.some((f) => f.startsWith('or:')))?.filters).toContain('or:email.ilike.%ana%,name.ilike.%ana%')
  })
  it('término vacío no consulta', async () => {
    const { db, calls } = fakeDb({})
    await adminQuickSearch(db, 't1', '', all)
    expect(calls).toHaveLength(0)
  })
})
