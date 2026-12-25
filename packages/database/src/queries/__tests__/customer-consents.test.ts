import { currentConsents, normalizeConsentEmail, consentSourceForUnsubscribe, isConsentChannel } from '../../lib/consents'
import { recordConsent, getCustomerConsents, isConsentWithdrawn } from '../customer-consents'
import type { Db } from '../../client'

/** Fake mínimo de PostgREST para `customer_consents` (filtra por eq, ordena por created_at desc). */
function fakeDb(opts: { missing?: boolean } = {}) {
  const rows: Array<Record<string, unknown>> = []
  let clock = 0
  const db = {
    from(table: string) {
      const filters: Array<[string, unknown]> = []
      let lim = Infinity
      const run = () => {
        if (opts.missing) return { data: null, error: { message: `relation "public.${table}" does not exist` } }
        const out = rows.filter((r) => filters.every(([k, v]) => r[k] === v)).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
        return { data: out.slice(0, lim), error: null }
      }
      const q = {
        select: () => q, eq: (k: string, v: unknown) => { filters.push([k, v]); return q },
        order: () => q, limit: (n: number) => { lim = n; return q },
        then: (res: (v: unknown) => unknown) => Promise.resolve(run()).then(res),
        insert: async (row: Record<string, unknown>) => {
          if (opts.missing) return { error: { message: 'missing customer_consents' } }
          rows.push({ ...row, created_at: `2026-12-25T00:00:${String(clock++).padStart(2, '0')}Z` }); return { error: null }
        },
      }
      return q
    },
  }
  return { db: db as unknown as Db, rows }
}

describe('HU-527 · consentimiento (puro)', () => {
  it('el vigente es el último por canal', () => {
    const c = currentConsents([
      { channel: 'newsletter', granted: true, source: 'sitio', created_at: '2026-01-01' },
      { channel: 'newsletter', granted: false, source: 'baja', created_at: '2026-02-01' },
      { channel: 'whatsapp', granted: true, source: 'checkout', created_at: '2026-01-15' },
    ])
    expect(c.newsletter).toEqual({ granted: false, source: 'baja', at: '2026-02-01' })
    expect(c.whatsapp?.granted).toBe(true)
    expect(c.sms).toBeNull()
  })
  it('normaliza correo, canales y origen de la baja', () => {
    expect(normalizeConsentEmail(' Ana@X.co ')).toBe('ana@x.co')
    expect(normalizeConsentEmail('no')).toBeNull()
    expect(isConsentChannel('sms')).toBe(true)
    expect(isConsentChannel('email')).toBe(false)
    expect(consentSourceForUnsubscribe('site')).toBe('baja')
    expect(consentSourceForUnsubscribe('provider')).toBe('proveedor')
    expect(consentSourceForUnsubscribe('admin')).toBe('panel')
  })
})

describe('HU-527 · historial de consentimiento (datos)', () => {
  it('registra cambios sin repetir el mismo estado', async () => {
    const { db, rows } = fakeDb()
    await recordConsent(db, 't1', { email: 'Ana@x.co', channel: 'whatsapp', granted: true, source: 'checkout' })
    await recordConsent(db, 't1', { email: 'ana@x.co', channel: 'whatsapp', granted: true, source: 'checkout' })
    await recordConsent(db, 't1', { email: 'ana@x.co', channel: 'whatsapp', granted: false, source: 'cuenta' })
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ tenant_id: 't1', email: 'ana@x.co', granted: true })
    expect(await isConsentWithdrawn(db, 't1', 'ana@x.co', 'whatsapp')).toBe(true)
    expect(await isConsentWithdrawn(db, 't1', 'otra@x.co', 'whatsapp')).toBe(false)
    const { history, current } = await getCustomerConsents(db, 't1', 'ana@x.co')
    expect(history).toHaveLength(2)
    expect(current.whatsapp).toMatchObject({ granted: false, source: 'cuenta' })
  })
  it('sin la migración 137: no lanza, avisa y falla abierto', async () => {
    const { db } = fakeDb({ missing: true })
    expect(await recordConsent(db, 't1', { email: 'a@x.co', channel: 'sms', granted: true, source: 'cuenta' })).toBe(false)
    expect(await isConsentWithdrawn(db, 't1', 'a@x.co', 'sms')).toBe(false)
    expect((await getCustomerConsents(db, 't1', 'a@x.co')).missing).toBe(true)
  })
})
