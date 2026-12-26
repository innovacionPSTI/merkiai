import { getSetupFacts } from '../setup-progress'
import type { Db } from '../../client'

function fakeDb(tables: Record<string, { rows?: unknown[]; one?: unknown; count?: number; error?: boolean }>) {
  const db = {
    from(table: string) {
      const cfg = tables[table] ?? {}
      const filters: Record<string, unknown> = {}
      const res = () => cfg.error ? { data: null, error: { message: 'x' }, count: null } : { data: (cfg.rows ?? []).filter((r) => Object.entries(filters).every(([k, v]) => (r as Record<string, unknown>)[k] === v)), error: null, count: cfg.count ?? null }
      const q = {
        select: () => q, limit: () => q, in: () => q,
        eq: (k: string, v: unknown) => { if (k !== 'tenant_id') filters[k] = v; return q },
        maybeSingle: async () => ({ data: cfg.one ?? null, error: null }),
        then: (r: (v: unknown) => unknown) => Promise.resolve(res()).then(r),
      }
      return q
    },
  }
  return db as unknown as Db
}

describe('HU-531 · avance de la tienda', () => {
  it('marca lo que existe', async () => {
    const f = await getSetupFacts(fakeDb({
      products: { count: 4 },
      integration_instances: { rows: [{ kind: 'payment', is_active: true, enabled: true }, { kind: 'email', is_active: true, enabled: false }] },
      shipping_config: { one: { fixed_rate: 0, free_shipping_enabled: true } },
      tax_rules: { rows: [] },
      store_config: { one: { logo_url: 'https://x/logo.png', terms_content: 'T', privacy_content: '' } },
      pages: { rows: [] },
    }), 't1')
    expect(f).toEqual({ products: 4, payment: true, shipping: true, taxes: false, email: false, messaging: false, marketing: false, logo: true, legal: false })
  })
  it('errores → no listo, sin lanzar', async () => {
    const f = await getSetupFacts(fakeDb({ products: { error: true }, integration_instances: { error: true }, pages: { error: true }, tax_rules: { error: true } }), 't1')
    expect(f.products).toBe(0)
    expect(f.payment).toBe(false)
    expect(f.legal).toBe(false)
  })
})
