import { retentionPolicy, retentionCutoff, purgeExpiredData } from '../retention'

describe('HU-185 · retención de datos', () => {
  it('política por defecto y mínimos legales en los overrides', () => {
    const def = Object.fromEntries(retentionPolicy({}).map((r) => [r.table, r.days]))
    expect(def).toMatchObject({ audit_log: 400, email_log: 180, abandoned_carts: 90, web_vitals: 30, rate_limit_counters: 2 })
    const ov = Object.fromEntries(retentionPolicy({ RETENTION_AUDIT_DAYS: '90', RETENTION_EMAIL_DAYS: '10' }).map((r) => [r.table, r.days]))
    expect(ov.audit_log).toBe(365) // nunca menos de un año (PCI DSS 10.7)
    expect(ov.email_log).toBe(30)
    expect(Object.fromEntries(retentionPolicy({ RETENTION_AUDIT_DAYS: '730' }).map((r) => [r.table, r.days])).audit_log).toBe(730)
  })

  it('fecha de corte', () => {
    expect(retentionCutoff({ days: 30 }, new Date('2026-11-30T00:00:00Z'))).toBe('2026-10-31T00:00:00.000Z')
  })

  it('aplica filtros por regla y sigue aunque una tabla falle', async () => {
    const calls: Array<{ table: string; ops: string[] }> = []
    const db = {
      from: (table: string) => {
        const ops: string[] = []
        calls.push({ table, ops })
        const q: Record<string, unknown> = {
          delete: () => q,
          lt: (c: string, v: string) => { ops.push(`lt:${c}:${v.slice(0, 10)}`); return q },
          in: (c: string, v: string[]) => { ops.push(`in:${c}:${v.join('|')}`); return q },
          not: (c: string, op: string) => { ops.push(`not:${c}:${op}`); return q },
          then: (res: (v: unknown) => void) => res(table === 'web_vitals' ? { error: { message: 'relation does not exist' } } : { error: null, count: 3 }),
        }
        return q
      },
    }
    const out = await purgeExpiredData(db as never, { now: new Date('2026-11-30T00:00:00Z'), policy: retentionPolicy({}) })
    expect(out.find((r) => r.table === 'audit_log')).toEqual({ table: 'audit_log', deleted: 3 })
    expect(out.find((r) => r.table === 'web_vitals')).toMatchObject({ deleted: 0, error: 'relation does not exist' })
    expect(calls.find((c) => c.table === 'abandoned_carts')?.ops).toEqual(['lt:updated_at:2026-09-01', 'in:status:recovered|opted_out|expired'])
    expect(calls.find((c) => c.table === 'stock_notifications')?.ops).toContain('not:notified_at:is')
    expect(out).toHaveLength(8)
    expect(out.find((r) => r.table === 'ai_events')).toBeTruthy()
  })
})
