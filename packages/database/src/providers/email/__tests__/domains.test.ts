/**
 * HU-175 · Dominios de envío por tienda: adaptador Resend, validación y orquestación.
 */
import { ResendDomainProvider, mapProviderStatus, normalizeSendingDomain, EmailDomainError, type EmailDomainProvider, type ProviderDomain } from '../domains'
import { registerSendingDomain, refreshSendingDomain, removeSendingDomain, getSendingDomain } from '../../../queries/email-sending-domains'
import { resolveEmailConfig } from '../../../lib/email-config'

const T = '11111111-1111-1111-1111-111111111111'

// ── adaptador ────────────────────────────────────────────────────────────────
function fakeFetch(responses: Array<{ status: number; body?: unknown }>) {
  const calls: Array<{ url: string; method: string; body?: string; auth?: string }> = []
  const f = (async (url: string, init: RequestInit = {}) => {
    calls.push({ url, method: init.method ?? 'GET', body: init.body as string | undefined, auth: (init.headers as Record<string, string>)?.Authorization })
    const r = responses.shift() ?? { status: 500 }
    return {
      ok: r.status >= 200 && r.status < 300, status: r.status,
      json: async () => r.body, text: async () => (typeof r.body === 'string' ? r.body : JSON.stringify(r.body ?? '')),
    } as Response
  }) as unknown as typeof fetch
  return { f, calls }
}

const RESEND_DOMAIN = {
  id: 'dom_1', name: 'mitienda.com', status: 'not_started',
  records: [
    { record: 'SPF', name: 'send', type: 'MX', value: 'feedback-smtp.us-east-1.amazonses.com', priority: 10, status: 'not_started' },
    { record: 'SPF', name: 'send', type: 'TXT', value: 'v=spf1 include:amazonses.com ~all', status: 'not_started' },
    { record: 'DKIM', name: 'resend._domainkey', type: 'TXT', value: 'p=MIGf...', status: 'not_started' },
  ],
}

describe('ResendDomainProvider', () => {
  it('crea el dominio con la API key de la plataforma y agrega DMARC recomendado', async () => {
    const { f, calls } = fakeFetch([{ status: 200, body: RESEND_DOMAIN }])
    const d = await new ResendDomainProvider('re_test', f).create('mitienda.com')
    expect(calls[0]).toMatchObject({ url: 'https://api.resend.com/domains', method: 'POST', auth: 'Bearer re_test' })
    expect(JSON.parse(calls[0].body!)).toEqual({ name: 'mitienda.com' })
    expect(d.status).toBe('pending')
    expect(d.records.map((r) => r.purpose)).toEqual(['SPF', 'SPF', 'DKIM', 'DMARC'])
    expect(d.records[0].priority).toBe(10)
    expect(d.records[3]).toMatchObject({ name: '_dmarc.mitienda.com', recommended: true })
  })

  it('traduce errores del proveedor a códigos abstractos', async () => {
    const dup = fakeFetch([{ status: 409, body: 'domain already exists' }])
    await expect(new ResendDomainProvider('k', dup.f).create('x.com')).rejects.toMatchObject({ code: 'duplicate' })
    const nf = fakeFetch([{ status: 404 }])
    await expect(new ResendDomainProvider('k', nf.f).get('nope')).rejects.toMatchObject({ code: 'not_found' })
    const down = fakeFetch([{ status: 503 }])
    await expect(new ResendDomainProvider('k', down.f).get('x')).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('sin API key no se construye', () => {
    expect(() => new ResendDomainProvider('')).toThrow(EmailDomainError)
  })

  it('mapea estados del proveedor (AC-2)', () => {
    expect(mapProviderStatus('not_started')).toBe('pending')
    expect(mapProviderStatus('pending')).toBe('verifying')
    expect(mapProviderStatus('temporary_failure')).toBe('verifying')
    expect(mapProviderStatus('verified')).toBe('verified')
    expect(mapProviderStatus('failed')).toBe('failed')
  })
})

describe('normalizeSendingDomain', () => {
  it('acepta URL o correo y normaliza', () => {
    expect(normalizeSendingDomain('https://MiTienda.com/', 'Hola')).toEqual({ ok: true, domain: 'mitienda.com', fromLocal: 'hola' })
    expect(normalizeSendingDomain('ventas@shop.mitienda.co')).toMatchObject({ ok: true, domain: 'shop.mitienda.co', fromLocal: 'pedidos' })
  })
  it('rechaza inválidos, buzones públicos y dominios de la plataforma', () => {
    expect(normalizeSendingDomain('localhost')).toEqual({ ok: false, error: 'invalid_domain' })
    expect(normalizeSendingDomain('gmail.com')).toEqual({ ok: false, error: 'public_mailbox' })
    expect(normalizeSendingDomain('tienda.merkiai.com', 'x', ['merkiai.com'])).toEqual({ ok: false, error: 'platform_domain' })
    expect(normalizeSendingDomain('mitienda.com', 'no válido')).toEqual({ ok: false, error: 'invalid_local' })
  })
})

// ── orquestación con una BD falsa ─────────────────────────────────────────────
function fakeDb(opts: { uniqueViolation?: boolean } = {}) {
  const rows = new Map<string, Record<string, unknown>>()
  const db = {
    rows,
    from(table: string) {
      if (table !== 'email_sending_domains') return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }
      return {
        select: () => ({ eq: (_c: string, v: string) => ({ maybeSingle: async () => ({ data: rows.get(v) ?? null, error: null }) }) }),
        insert: (row: Record<string, unknown>) => ({ select: () => ({ single: async () => {
          if (opts.uniqueViolation) return { data: null, error: { message: 'duplicate key value violates unique constraint' } }
          const full = { from_local: 'pedidos', records: [], last_error: null, verified_at: null, created_at: 'x', ...row }
          rows.set(row.tenant_id as string, full); return { data: full, error: null }
        } }) }),
        update: (patch: Record<string, unknown>) => ({ eq: (_c: string, v: string) => ({ select: () => ({ maybeSingle: async () => {
          const cur = rows.get(v); if (!cur) return { data: null, error: null }
          const next = { ...cur, ...patch }; rows.set(v, next); return { data: next, error: null }
        } }) }) }),
        delete: () => ({ eq: async (_c: string, v: string) => { rows.delete(v); return { error: null } } }),
      }
    },
  }
  return db
}

function fakeProvider(statusSeq: ProviderDomain['status'][] = ['pending']): EmailDomainProvider & { removed: string[]; verified: string[] } {
  const seq = [...statusSeq]
  const mk = (status: ProviderDomain['status']): ProviderDomain => ({ id: 'dom_1', name: 'mitienda.com', status, records: [{ purpose: 'DKIM', type: 'TXT', name: 'resend._domainkey', value: 'p=x' }] })
  return {
    name: 'resend', removed: [], verified: [],
    async create() { return mk(seq.shift() ?? 'pending') },
    async get() { return mk(seq.shift() ?? 'pending') },
    async verify(id: string) { this.verified.push(id) },
    async remove(id: string) { this.removed.push(id) },
  }
}

describe('registerSendingDomain / refreshSendingDomain', () => {
  it('AC-1: alta guarda dominio, remitente y registros DNS', async () => {
    const db = fakeDb()
    const r = await registerSendingDomain(db as never, T, fakeProvider(), { domain: 'MiTienda.com', fromLocal: 'pedidos' })
    expect(r).toMatchObject({ ok: true, domain: { domain: 'mitienda.com', fromEmail: 'pedidos@mitienda.com', status: 'pending' } })
    expect((await getSendingDomain(db as never, T))?.records).toHaveLength(1)
  })

  it('AC-5: un dominio por tienda; choque con otra tienda libera el alta en el proveedor', async () => {
    const db = fakeDb()
    const p = fakeProvider()
    await registerSendingDomain(db as never, T, p, { domain: 'mitienda.com' })
    expect(await registerSendingDomain(db as never, T, p, { domain: 'otra.com' })).toEqual({ ok: false, error: 'already_configured' })

    const clash = fakeProvider()
    expect(await registerSendingDomain(fakeDb({ uniqueViolation: true }) as never, T, clash, { domain: 'mitienda.com' }))
      .toEqual({ ok: false, error: 'duplicate' })
    expect(clash.removed).toEqual(['dom_1'])
  })

  it('AC-2/3: verificar pasa por verifying y termina en verified con fecha', async () => {
    const db = fakeDb()
    const p = fakeProvider(['pending', 'verifying', 'verified'])
    await registerSendingDomain(db as never, T, p, { domain: 'mitienda.com' })
    const v1 = await refreshSendingDomain(db as never, T, p, { verify: true, force: true })
    expect(v1?.status).toBe('verifying')
    expect(p.verified).toEqual(['dom_1'])
    const v2 = await refreshSendingDomain(db as never, T, p, { force: true })
    expect(v2?.status).toBe('verified')
    expect(v2?.verifiedAt).toBeTruthy()
  })

  it('no consulta el proveedor más de una vez por minuto sin force', async () => {
    const db = fakeDb()
    const p = fakeProvider(['pending'])
    const spy = jest.spyOn(p, 'get')
    await registerSendingDomain(db as never, T, p, { domain: 'mitienda.com' })
    await refreshSendingDomain(db as never, T, p)
    expect(spy).not.toHaveBeenCalled()
  })

  it('quitar el dominio lo borra del proveedor y de la BD', async () => {
    const db = fakeDb()
    const p = fakeProvider()
    await registerSendingDomain(db as never, T, p, { domain: 'mitienda.com' })
    await removeSendingDomain(db as never, T, p)
    expect(p.removed).toEqual(['dom_1'])
    expect(await getSendingDomain(db as never, T)).toBeNull()
  })
})

describe('AC-4 · resolveEmailConfig con cuenta de la plataforma', () => {
  const env = { ...process.env }
  afterEach(() => { process.env = { ...env } })

  it('sin cuenta de plataforma ni proveedor propio → null (como antes)', async () => {
    delete process.env.PLATFORM_EMAIL_API_KEY
    expect(await resolveEmailConfig(fakeDb() as never, T)).toBeNull()
  })

  it('dominio no verificado → remitente de la plataforma; verificado → el de la tienda', async () => {
    process.env.PLATFORM_EMAIL_API_KEY = 're_platform'
    process.env.PLATFORM_EMAIL_FROM = 'no-reply@plataforma.test'
    const db = fakeDb()
    const p = fakeProvider(['pending', 'verified'])
    await registerSendingDomain(db as never, T, p, { domain: 'mitienda.com', fromLocal: 'hola' })
    expect(await resolveEmailConfig(db as never, T)).toMatchObject({ fromEmail: 'no-reply@plataforma.test', source: 'platform', apiKey: 're_platform' })
    await refreshSendingDomain(db as never, T, p, { force: true })
    expect(await resolveEmailConfig(db as never, T)).toMatchObject({ fromEmail: 'hola@mitienda.com', source: 'managed_domain' })
  })
})
