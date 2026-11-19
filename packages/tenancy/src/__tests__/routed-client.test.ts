import { decodeJwt } from 'jose'
import { createRoutedTenantClient, createControlPlaneTargetResolver, rewriteUrl, verifyTenantJwt } from '../index'

const SHARED = { url: 'https://shared.example.co', anonKey: 'shared-anon', jwtSecret: 'shared-secret-0123456789abcdef0123' }
const DEDICATED = { url: 'https://dedicated.example.co', anonKey: 'ded-anon', jwtSecret: 'ded-secret-0123456789abcdef012345' }

type Call = { url: string; headers: Headers }

function fakeFetch(calls: Call[]): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    calls.push({ url, headers: new Headers(init?.headers) })
    return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
}

function bearer(c: Call): string {
  return (c.headers.get('authorization') ?? '').replace(/^Bearer /, '')
}

describe('HU-438 · createRoutedTenantClient', () => {
  it('compartido: sin cambios de URL ni apikey; firma con el secret compartido', async () => {
    const calls: Call[] = []
    const db = createRoutedTenantClient({ shared: SHARED, tenantId: 't1', userId: 'u1', fetch: fakeFetch(calls) })
    await db.from('products').select('id')
    expect(calls).toHaveLength(1)
    expect(calls[0].url.startsWith('https://shared.example.co/rest/v1/products')).toBe(true)
    expect(calls[0].headers.get('apikey')).toBe('shared-anon')
    const claims = await verifyTenantJwt(bearer(calls[0]), SHARED.jwtSecret)
    expect(claims.tenant_id).toBe('t1')
  })

  it('dedicado (resolver): reescribe origen, apikey y firma con su secret', async () => {
    const calls: Call[] = []
    const resolveTarget = jest.fn(async () => DEDICATED)
    const db = createRoutedTenantClient({
      shared: SHARED, tenantId: 't2', userId: 'admin', claims: { is_admin: true },
      resolveTarget, fetch: fakeFetch(calls),
    })
    await db.from('orders').select('id').eq('status', 'paid')
    await db.from('orders').select('id')
    expect(resolveTarget).toHaveBeenCalledTimes(1) // memoizado por cliente
    expect(calls[0].url).toMatch(/^https:\/\/dedicated\.example\.co\/rest\/v1\/orders\?select=id&status=eq\.paid$/)
    expect(calls[0].headers.get('apikey')).toBe('ded-anon')
    const claims = await verifyTenantJwt(bearer(calls[0]), DEDICATED.jwtSecret)
    expect(claims.tenant_id).toBe('t2')
    expect(decodeJwt(bearer(calls[0])).is_admin).toBe(true)
    await expect(verifyTenantJwt(bearer(calls[0]), SHARED.jwtSecret)).rejects.toThrow()
  })

  it('target conocido (por host) evita el resolver', async () => {
    const calls: Call[] = []
    const resolveTarget = jest.fn(async () => null)
    const db = createRoutedTenantClient({ shared: SHARED, tenantId: 't3', userId: 'u', target: DEDICATED, resolveTarget, fetch: fakeFetch(calls) })
    await db.from('x').select('*')
    expect(resolveTarget).not.toHaveBeenCalled()
    expect(calls[0].url.startsWith('https://dedicated.example.co/')).toBe(true)
  })

  it('fail-closed: si el resolver falla NO consulta el compartido', async () => {
    const calls: Call[] = []
    const db = createRoutedTenantClient({
      shared: SHARED, tenantId: 't4', userId: 'u',
      resolveTarget: async () => { throw new Error('console caído') }, fetch: fakeFetch(calls),
    })
    const { error } = await db.from('x').select('*').retry(false)
    expect(error).toBeTruthy()
    expect(calls).toHaveLength(0)
  })

  it('fail-closed: dedicado sin jwtSecret propio no firma con el compartido', async () => {
    const calls: Call[] = []
    const db = createRoutedTenantClient({
      shared: SHARED, tenantId: 't5', userId: 'u',
      target: { url: DEDICATED.url, anonKey: DEDICATED.anonKey }, fetch: fakeFetch(calls),
    })
    const { error } = await db.from('x').select('*').retry(false)
    expect(error).toBeTruthy()
    expect(calls).toHaveLength(0)
  })

  it('rewriteUrl solo toca el origen compartido', () => {
    expect(rewriteUrl('https://shared.example.co/storage/v1/object/a?b=1', SHARED.url, DEDICATED.url))
      .toBe('https://dedicated.example.co/storage/v1/object/a?b=1')
    expect(rewriteUrl('https://other.example.com/x', SHARED.url, DEDICATED.url)).toBe('https://other.example.com/x')
  })
})

describe('HU-438 · createControlPlaneTargetResolver', () => {
  function consoleFetch(body: unknown, status = 200) {
    return jest.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })) as unknown as jest.Mock & typeof fetch
  }

  it('sin configuración → compartido (null) sin llamar a la consola', async () => {
    const f = consoleFetch({})
    const r = createControlPlaneTargetResolver({ fetch: f })
    await expect(r('t')).resolves.toBeNull()
    expect(f).not.toHaveBeenCalled()
  })

  it('cachea con TTL (incluye compartido) y envía el secreto interno', async () => {
    let t = 0
    const f = consoleFetch({ target: null })
    const r = createControlPlaneTargetResolver({ baseUrl: 'https://console.example.com/', secret: 's', ttlMs: 1000, fetch: f, now: () => t })
    await r('t1'); await r('t1')
    expect(f).toHaveBeenCalledTimes(1)
    const [url, init] = f.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://console.example.com/api/internal/tenants/t1/db-target')
    expect((init.headers as Record<string, string>)['x-internal-secret']).toBe('s')
    t = 2000
    await r('t1')
    expect(f).toHaveBeenCalledTimes(2)
  })

  it('devuelve el destino dedicado y deduplica requests en vuelo', async () => {
    const f = consoleFetch({ target: DEDICATED })
    const r = createControlPlaneTargetResolver({ baseUrl: 'https://c', secret: 's', fetch: f })
    const [a, b] = await Promise.all([r('t2'), r('t2')])
    expect(a).toEqual(DEDICATED)
    expect(b).toEqual(DEDICATED)
    expect(f).toHaveBeenCalledTimes(1)
  })

  it('error del control plane → lanza y no cachea', async () => {
    const f = consoleFetch({ error: 'dedicated_resolve_failed' }, 503)
    const r = createControlPlaneTargetResolver({ baseUrl: 'https://c', secret: 's', fetch: f })
    await expect(r('t3')).rejects.toThrow('503')
    await expect(r('t3')).rejects.toThrow('503')
    expect(f).toHaveBeenCalledTimes(2)
  })
})
