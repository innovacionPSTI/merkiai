import {
  sanitizeTracking, utmFromSearch, parseUtmCookie, resolveAttribution, aggregateCampaigns,
  BrevoProvider, marketingProviderFrom, campaignsToCsv,
} from '../marketing'

describe('sanitizeTracking (HU-330)', () => {
  it('normaliza y acepta IDs válidos', () => {
    const r = sanitizeTracking({ ga4_id: ' g-abc123xyz ', meta_pixel_id: '1234567890123', clarity_id: 'AbCd1234', linkedin_partner_id: '123456' })
    expect(r).toEqual({ ok: true, value: { ga4_id: 'G-ABC123XYZ', meta_pixel_id: '1234567890123', clarity_id: 'abcd1234', linkedin_partner_id: '123456' } })
  })
  it('omite vacíos', () => {
    expect(sanitizeTracking({ ga4_id: '', meta_pixel_id: '  ' })).toEqual({ ok: true, value: {} })
  })
  it('rechaza formatos inválidos (evita inyección en el script)', () => {
    expect(sanitizeTracking({ ga4_id: "G-1');alert(1)//" }).ok).toBe(false)
    expect(sanitizeTracking({ meta_pixel_id: 'abc' }).ok).toBe(false)
    expect(sanitizeTracking({ ga4_id: 'UA-1234-1' }).ok).toBe(false)
  })
})

describe('atribución (HU-331)', () => {
  const now = new Date('2026-11-01T00:00:00Z')
  it('extrae UTM de la URL', () => {
    expect(utmFromSearch('?utm_source=ig&utm_medium=social&utm_campaign=black&x=1', '/landing', now)).toEqual({
      utm_source: 'ig', utm_medium: 'social', utm_campaign: 'black', landing: '/landing', ts: now.toISOString(),
    })
  })
  it('infiere fuente por gclid/fbclid y devuelve null sin campaña', () => {
    expect(utmFromSearch('gclid=abc', undefined, now)).toMatchObject({ utm_source: 'google', utm_medium: 'cpc' })
    expect(utmFromSearch('fbclid=abc', undefined, now)).toMatchObject({ utm_source: 'facebook' })
    expect(utmFromSearch('?q=café', undefined, now)).toBeNull()
  })
  it('parsea la cookie de forma segura', () => {
    const raw = encodeURIComponent(JSON.stringify({ utm_source: 'news', utm_campaign: 'nov', evil: 1 }))
    expect(parseUtmCookie(raw)).toEqual({ utm_source: 'news', utm_campaign: 'nov' })
    expect(parseUtmCookie('no-json')).toBeNull()
    expect(parseUtmCookie(encodeURIComponent('{"utm_term":"x"}'))).toBeNull()
  })
  it('prefiere la atribución explícita y si no usa el primer toque', () => {
    expect(resolveAttribution({ utm_source: 'a' }, { utm_source: 'b' })).toEqual({ utm_source: 'a' })
    expect(resolveAttribution({}, { utm_source: 'b', utm_campaign: 'c' })).toEqual({ utm_source: 'b', utm_campaign: 'c' })
    expect(resolveAttribution(null, null)).toEqual({})
  })
  it('agrega conversiones por campaña', () => {
    const rows = aggregateCampaigns({
      orders: [{ utm: { utm_source: 'ig', utm_campaign: 'black' }, total: 100 }, { utm: {}, total: 50 }, { utm: { utm_source: 'ig', utm_campaign: 'black' }, total: 30 }],
      leads: [{ utm: { utm_source: 'ig', utm_campaign: 'black' } }, { utm: null }],
      requests: [{ utm: { utm_source: 'google', utm_medium: 'cpc' } }],
    })
    expect(rows[0]).toEqual({ source: 'ig', medium: '—', campaign: 'black', orders: 2, revenue: 130, leads: 1, requests: 0 })
    expect(rows.find((r) => r.source === '(directo)')).toMatchObject({ orders: 1, revenue: 50, leads: 1 })
    expect(rows.find((r) => r.source === 'google')).toMatchObject({ requests: 1 })
  })
  it('no mezcla monedas en los ingresos', () => {
    const rows = aggregateCampaigns({ orders: [{ utm: {}, total: 100, currency: 'USD' }, { utm: {}, total: 50, currency: 'cop' }], leads: [], requests: [] })
    expect(rows[0]).toMatchObject({ orders: 2, revenue: 50 })
  })
})

describe('campaignsToCsv', () => {
  it('neutraliza fórmulas en UTM (vienen de la URL)', () => {
    const csv = campaignsToCsv([{ source: '=HYPERLINK("x")', medium: 'cpc', campaign: 'a,b', orders: 1, revenue: 10.5, leads: 0, requests: 0 }])
    expect(csv.split('\n')[1]).toBe(`"'=HYPERLINK(""x"")",cpc,"a,b",1,10.5,0,0`)
  })
})

describe('MarketingProvider (HU-332)', () => {
  it('Brevo hace upsert del contacto con listas y nombre', async () => {
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, status: 201 })
    await new BrevoProvider('k', fetchMock as never).upsertContact({ email: 'a@b.co', name: 'Ana María Pérez' }, [3])
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://api.brevo.com/v3/contacts')
    expect(init.headers['api-key']).toBe('k')
    expect(JSON.parse(init.body)).toEqual({ email: 'a@b.co', updateEnabled: true, listIds: [3], attributes: { FIRSTNAME: 'Ana', LASTNAME: 'María Pérez' } })
  })
  it('lanza si Brevo responde error', async () => {
    const fetchMock = jest.fn().mockResolvedValue({ ok: false, status: 401 })
    await expect(new BrevoProvider('k', fetchMock as never).upsertContact({ email: 'a@b.co' }, [])).rejects.toThrow('brevo 401')
  })
  it('construye el proveedor con listas por evento', () => {
    const m = marketingProviderFrom('brevo', { api_key: 'k', list_leads: '2, 5', list_requests: 'x', list_customers: '' })
    expect(m?.provider.name).toBe('brevo')
    expect(m?.lists).toEqual({ lead: [2, 5], request: [], customer: [], newsletter: [] })
    expect(marketingProviderFrom('brevo', {})).toBeNull()
    expect(marketingProviderFrom('otro', { api_key: 'k' })).toBeNull()
  })
})
