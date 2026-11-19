import { withTenant, buildJwtClaims, type SqlClient } from '../index'

function fakeConn(failOn?: RegExp) {
  const log: Array<{ text: string; params?: unknown[] }> = []
  const conn: SqlClient = {
    async query(text, params) {
      log.push({ text, params })
      if (failOn && failOn.test(text)) throw new Error('boom')
      return { rows: [] }
    },
  }
  return { conn, log }
}

describe('HU-444 · buildJwtClaims', () => {
  it('role/tenant_id/sub mandan sobre los claims extra', () => {
    expect(buildJwtClaims({ role: 'authenticated', tenantId: 't1', userId: 'u1', claims: { is_admin: true, role: 'x', tenant_id: 'otro' } }))
      .toEqual({ is_admin: true, role: 'authenticated', tenant_id: 't1', sub: 'u1' })
  })
  it('fail-closed: anon/authenticated sin tenant', () => {
    expect(() => buildJwtClaims({ role: 'anon' })).toThrow('tenantId requerido')
  })
  it('service_role solo con allowServiceRole', () => {
    expect(() => buildJwtClaims({ role: 'service_role' })).toThrow('allowServiceRole')
    expect(buildJwtClaims({ role: 'service_role', allowServiceRole: true })).toEqual({ role: 'service_role' })
  })
  it('rechaza roles fuera de la lista blanca (evita inyección en set role)', () => {
    expect(() => buildJwtClaims({ role: 'postgres; drop table x' as never, tenantId: 't' })).toThrow('rol no permitido')
  })
})

describe('HU-444 · withTenant', () => {
  it('fija el contexto LOCAL a la transacción y hace commit', async () => {
    const { conn, log } = fakeConn()
    const r = await withTenant(conn, { role: 'authenticated', tenantId: 't1', userId: 'u1' }, async (tx) => {
      await tx.query('select 1')
      return 42
    })
    expect(r).toBe(42)
    expect(log.map((l) => l.text)).toEqual([
      'begin',
      "select set_config('request.jwt.claims', $1, true)",
      "select set_config('request.jwt.claim.sub', $1, true)",
      "select set_config('request.jwt.claim.role', $1, true)",
      'set local role authenticated',
      'select 1',
      'commit',
    ])
    expect(JSON.parse(log[1].params![0] as string)).toEqual({ role: 'authenticated', tenant_id: 't1', sub: 'u1' })
  })

  it('rollback y relanza si fn falla', async () => {
    const { conn, log } = fakeConn(/^select 1/)
    await expect(withTenant(conn, { role: 'anon', tenantId: 't1' }, async (tx) => { await tx.query('select 1') })).rejects.toThrow('boom')
    expect(log[log.length - 1].text).toBe('rollback')
    expect(log.some((l) => l.text === 'commit')).toBe(false)
  })

  it('no abre transacción si las opciones son inválidas', async () => {
    const { conn, log } = fakeConn()
    await expect(withTenant(conn, { role: 'authenticated' }, async () => 1)).rejects.toThrow()
    expect(log).toHaveLength(0)
  })
})
