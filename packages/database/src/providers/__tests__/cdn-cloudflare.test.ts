import { cdnConfigFromEnv, storefrontHosts, purgeRequests, purgeCdnHosts } from '../cdn'

const ZONE = 'a'.repeat(32)

describe('HU-515 · purga del caché de borde por comercio', () => {
  it('sin zona o token es un no-op', async () => {
    expect(cdnConfigFromEnv({})).toBeNull()
    expect(cdnConfigFromEnv({ CLOUDFLARE_CDN_ZONE_ID: 'x', CLOUDFLARE_CDN_API_TOKEN: 't' })).toBeNull()
    expect(await purgeCdnHosts(['a.com'], null)).toEqual({ ok: false, skipped: true })
  })
  it('hosts del comercio: subdominio, dominio propio y www, sin basura', () => {
    expect(storefrontHosts({ subdomain: 'cafe', primaryDomain: 'WWW.Cafe-Rico.co' }, 'merkiai.com')).toEqual(['cafe.merkiai.com', 'cafe-rico.co', 'www.cafe-rico.co'])
    expect(storefrontHosts({ subdomain: 'bad host', primaryDomain: null }, 'merkiai.com')).toEqual([])
  })
  it('parte en lotes de 30 hosts', () => {
    const hosts = Array.from({ length: 65 }, (_, i) => `t${i}.merkiai.com`)
    const reqs = purgeRequests({ zoneId: ZONE, token: 't' }, hosts)
    expect(reqs.map((r) => r.body.hosts.length)).toEqual([30, 30, 5])
    expect(reqs[0].url).toBe(`https://api.cloudflare.com/client/v4/zones/${ZONE}/purge_cache`)
  })
  it('llama a la API con el token y reporta errores', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = []
    const ok = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response(JSON.stringify({ success: true }), { status: 200 }) }) as unknown as typeof fetch
    expect(await purgeCdnHosts(['a.merkiai.com'], { zoneId: ZONE, token: 'tok' }, ok)).toEqual({ ok: true, purged: 1 })
    expect((calls[0].init.headers as Record<string, string>).authorization).toBe('Bearer tok')
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ hosts: ['a.merkiai.com'] })
    const bad = (async () => new Response(JSON.stringify({ success: false, errors: [{ message: 'denied' }] }), { status: 403 })) as unknown as typeof fetch
    expect(await purgeCdnHosts(['a.merkiai.com'], { zoneId: ZONE, token: 'tok' }, bad)).toEqual({ ok: false, error: 'denied' })
  })
})
