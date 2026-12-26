import { getGroupKpis, isKpiGroup, countRepeat } from '../group-kpis'
import type { Db } from '../../client'

function fakeDb(counts: Record<string, number | 'error'>, orders: unknown[] = []) {
  const calls: Array<{ table: string; f: string[] }> = []
  const db = {
    from(table: string) {
      const c = { table, f: [] as string[] }; calls.push(c)
      const rec = (n: string) => (...a: unknown[]) => { c.f.push(`${n}:${a.map((x) => typeof x === 'object' ? JSON.stringify(x) : String(x)).join('|')}`); return q }
      const q: Record<string, unknown> = {
        select: rec('select'), eq: rec('eq'), gte: rec('gte'), lte: rec('lte'), gt: rec('gt'), lt: rec('lt'), in: rec('in'), order: rec('order'), limit: rec('limit'), or: rec('or'), neq: rec('neq'),
        then: (r: (v: unknown) => unknown) => {
          const v = counts[table]
          const head = c.f.some((x) => x.includes('exact'))
          return Promise.resolve(v === 'error' ? { error: { message: 'x' }, count: null, data: null } : head ? { count: v ?? 0, error: null } : { data: orders, error: null }).then(r)
        },
      }
      return q
    },
  }
  return { db: db as unknown as Db, calls }
}

describe('HU-528 · indicadores por grupo', () => {
  it('ventas: hoy, por despachar y ventas pagadas por moneda', async () => {
    const { db, calls } = fakeDb({ orders: 3 }, [{ total: 100, currency: 'COP' }, { total: 50, currency: 'COP' }])
    const k = await getGroupKpis(db, 't1', 'ventas', { now: new Date('2026-12-25T15:00:00Z') })
    expect(k.map((x) => x.key)).toEqual(['orders_today', 'to_ship', 'sales_month', 'overdue'])
    expect(k[3].value).toBeNull() // sin la función Cartera no se consulta
    expect(k[1]).toMatchObject({ value: 3, tone: 'warn' })
    expect(k[2].value).toEqual([{ currency: 'COP', amount: 150 }])
    expect(calls.every((c) => c.f.includes('eq:tenant_id|t1'))).toBe(true)
  })
  it('un indicador que falla queda en null', async () => {
    const { db } = fakeDb({ customers: 10, customer_segments: 'error' })
    const k = await getGroupKpis(db, 't1', 'clientes')
    expect(k.find((x) => x.key === 'customers')?.value).toBe(10)
    expect(k.find((x) => x.key === 'segments')?.value).toBeNull()
  })
  it('inventario usa el umbral de la tienda', async () => {
    const { db, calls } = fakeDb({ product_variants: 2, purchases: 1 })
    await getGroupKpis(db, 't1', 'inventario', { lowStockThreshold: 7 })
    expect(calls.some((c) => c.f.includes('lte:stock|7'))).toBe(true)
  })
  it('cartera vencida con la función activa', async () => {
    const { db, calls } = fakeDb({ orders: 0, receivable_documents: 2 })
    const k = await getGroupKpis(db, 't1', 'ventas', { now: new Date('2026-12-25T15:00:00Z'), receivables: true })
    expect(k.find((x) => x.key === 'overdue')).toMatchObject({ value: 2, tone: 'warn' })
    expect(calls.find((c) => c.table === 'receivable_documents')?.f).toContain('lt:due_date|2026-12-25')
  })
  it('recurrentes: 2+ pedidos pagados por correo', () => {
    expect(countRepeat([{ customer_email: 'A@x.co' }, { customer_email: 'a@x.co' }, { customer_email: 'b@x.co' }, { customer_email: null }])).toBe(1)
  })
  it('valida el grupo', () => {
    expect(isKpiGroup('marketing')).toBe(true)
    expect(isKpiGroup('sistema')).toBe(false)
  })
})
