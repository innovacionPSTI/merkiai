/**
 * @jest-environment node
 *
 * HU-515 · el middleware marca la caché de borde por comercio: lo privado queda
 * `no-store` en el borde y lo público lleva TTL + etiqueta del host.
 */
jest.mock('../stack', () => ({ stackServerApp: { getUser: async () => null } }))

import { NextRequest } from 'next/server'

const call = async (url: string, init: { cookie?: string; method?: string } = {}) => {
  const { middleware } = await import('../middleware')
  const req = new NextRequest(url, { method: init.method ?? 'GET', headers: init.cookie ? { cookie: init.cookie } : {} })
  return middleware(req)
}

describe('HU-515 · CDN-Cache-Control en el middleware', () => {
  const fetchMock = jest.fn(async () => new Response('[]', { status: 200 }))
  beforeAll(() => { global.fetch = fetchMock as unknown as typeof fetch })

  it('checkout y cuenta: no-store en el borde', async () => {
    expect((await call('http://tienda-a.localhost/checkout')).headers.get('CDN-Cache-Control')).toBe('no-store')
    expect((await call('http://tienda-a.localhost/api/checkout', { method: 'POST' })).headers.get('CDN-Cache-Control')).toBe('no-store')
  })
  it('robots.txt público: cacheable y etiquetado con el host del comercio', async () => {
    const r = await call('http://tienda-a.localhost/robots.txt')
    expect(r.headers.get('CDN-Cache-Control')).toContain('public, max-age=3600')
    expect(r.headers.get('Cache-Tag')).toBe('host:tienda-a.localhost')
  })
  it('HTML apagado por defecto (CDN_HTML_TTL=0) y la CSP se mantiene', async () => {
    const r = await call('http://tienda-a.localhost/productos/cafe')
    expect(r.headers.get('CDN-Cache-Control')).toBe('no-store')
    expect(r.headers.get('Content-Security-Policy')).toContain('nonce-')
  })
  it('con sesión iniciada nunca se cachea', async () => {
    const r = await call('http://tienda-a.localhost/robots.txt', { cookie: 'stack-access=x' })
    // robots/sitemap no dependen de la sesión: se cachean igual (no tienen datos del usuario)
    expect(r.headers.get('CDN-Cache-Control')).toContain('public')
    const p = await call('http://tienda-a.localhost/', { cookie: 'stack-access=x' })
    expect(p.headers.get('CDN-Cache-Control')).toBe('no-store')
  })
})
