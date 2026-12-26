import { parseInfraForm } from '../tenant-infra'

const raw = (over: Partial<Parameters<typeof parseInfraForm>[0]> = {}) => ({
  tenant_id: 't-1',
  db_ref: 'cliente-acme',
  db_url: 'https://acme.supabase.co',
  base_url: '',
  sentry_dsn: '',
  region: '',
  status: 'draft',
  ...over,
})

describe('parseInfraForm', () => {
  it('acepta una config válida y normaliza opcionales vacíos a null', () => {
    const r = parseInfraForm(raw())
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.value).toEqual({
        tenant_id: 't-1', db_ref: 'cliente-acme', db_url: 'https://acme.supabase.co',
        base_url: null, sentry_dsn: null, region: null, status: 'draft',
      })
    }
  })

  it('normaliza db_ref a minúsculas', () => {
    const r = parseInfraForm(raw({ db_ref: 'Cliente-ACME' }))
    expect(r.ok && r.value.db_ref).toBe('cliente-acme')
  })

  it('exige cliente', () => {
    expect(parseInfraForm(raw({ tenant_id: '' }))).toMatchObject({ ok: false })
  })

  it('rechaza db_ref "shared" y claves inválidas', () => {
    expect(parseInfraForm(raw({ db_ref: 'shared' }))).toMatchObject({ ok: false })
    expect(parseInfraForm(raw({ db_ref: 'a' }))).toMatchObject({ ok: false })        // muy corto
    expect(parseInfraForm(raw({ db_ref: 'con espacio' }))).toMatchObject({ ok: false })
  })

  it('exige endpoint con forma de URL', () => {
    expect(parseInfraForm(raw({ db_url: 'acme.supabase.co' }))).toMatchObject({ ok: false })
    expect(parseInfraForm(raw({ db_url: '' }))).toMatchObject({ ok: false })
  })

  it('rechaza estado inválido', () => {
    expect(parseInfraForm(raw({ status: 'live' }))).toMatchObject({ ok: false })
  })

  it('conserva los opcionales cuando vienen', () => {
    const r = parseInfraForm(raw({ base_url: 'https://acme.co', region: 'us-east-1', status: 'active' }))
    expect(r.ok && r.value).toMatchObject({ base_url: 'https://acme.co', region: 'us-east-1', status: 'active' })
  })
})

describe('HU-200 AC-7 · costo por destino', () => {
  const { costSummary } = jest.requireActual('../tenant-infra') as typeof import('../tenant-infra')
  it('acepta costo opcional con coma o punto y valida la moneda', () => {
    const ok = parseInfraForm({ ...raw(), monthly_cost: '45,50', cost_currency: 'usd' })
    expect(ok.ok && ok.value).toMatchObject({ monthly_cost_cents: 4550, cost_currency: 'USD' })
    const none = parseInfraForm(raw())
    expect(none.ok && 'monthly_cost_cents' in none.value).toBe(false)
    expect(parseInfraForm({ ...raw(), monthly_cost: 'diez' }).ok).toBe(false)
    expect(parseInfraForm({ ...raw(), monthly_cost: '10', cost_currency: 'pesos' }).ok).toBe(false)
  })
  it('margen = precio del plan − costo (misma moneda); cuenta las compartidas', () => {
    const r = costSummary(
      [{ tenant_id: 't1', tenant_name: 'Uno', db_ref: 'uno', region: null, status: 'active', monthly_cost_cents: 2500, cost_currency: 'USD' },
       { tenant_id: 't2', tenant_name: 'Dos', db_ref: 'dos', region: null, status: 'active', monthly_cost_cents: 3000, cost_currency: 'USD' }],
      [{ id: 't1', plan: 'pro' }, { id: 't2', plan: 'co' }, { id: 't3', plan: 'pro' }],
      [{ key: 'pro', name: 'Pro', price_cents: 9900, currency: 'USD' }, { key: 'co', name: 'CO', price_cents: 10000000, currency: 'COP' }],
    )
    expect(r.shared).toBe(1)
    expect(r.dedicated[0].marginCents).toBe(7400)
    expect(r.dedicated[1].marginCents).toBeNull()
    expect(r.totalByCurrency).toEqual({ USD: 5500 })
  })
})
