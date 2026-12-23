import { edgeCachePolicy, edgeCacheOptionsFromEnv } from '../edge-cache'

const req = (o: Partial<Parameters<typeof edgeCachePolicy>[0]> = {}) => ({ method: 'GET', pathname: '/', host: 'tienda-a.merkiai.com', cookieNames: [], status: 200, setsCookie: false, contentType: 'text/html; charset=utf-8', ...o })

describe('HU-515 · caché de borde por comercio', () => {
  it('HTML apagado por defecto (nonce del CSP)', () => {
    expect(edgeCachePolicy(req())).toMatchObject({ cacheable: false, reason: 'html-off', cdnCacheControl: 'no-store' })
  })
  it('HTML público y anónimo se cachea con TTL corto y etiqueta del comercio', () => {
    const d = edgeCachePolicy(req({ pathname: '/productos/cafe' }), { htmlTtl: 120 })
    expect(d.cacheable).toBe(true)
    expect(d.cdnCacheControl).toContain('max-age=120')
    expect(d.cacheTag).toBe('host:tienda-a.merkiai.com')
  })
  it('cada comercio tiene su propia etiqueta (sin mezcla entre hosts)', () => {
    const a = edgeCachePolicy(req({ host: 'tienda-a.merkiai.com:443' }), { htmlTtl: 60 }).cacheTag
    const b = edgeCachePolicy(req({ host: 'WWW.Tienda-B.com' }), { htmlTtl: 60 }).cacheTag
    expect(a).toBe('host:tienda-a.merkiai.com')
    expect(b).toBe('host:www.tienda-b.com')
  })
  it.each(['/checkout', '/account/pedidos', '/carrito', '/api/checkout', '/handler/sign-in', '/archivos/9', '/en/checkout', '/pagar-saldo/abc', '/es-CO/account'])('nunca cachea %s', (pathname) => {
    expect(edgeCachePolicy(req({ pathname }), { htmlTtl: 300 }).cacheable).toBe(false)
  })
  it('con sesión, vista previa o Set-Cookie no se cachea', () => {
    expect(edgeCachePolicy(req({ cookieNames: ['stack-access'] }), { htmlTtl: 300 }).reason).toBe('session')
    expect(edgeCachePolicy(req({ cookieNames: ['__merkiai_preview'] }), { htmlTtl: 300 }).reason).toBe('session')
    expect(edgeCachePolicy(req({ search: '?preview=1' }), { htmlTtl: 300 }).reason).toBe('sensitive-param')
    expect(edgeCachePolicy(req({ setsCookie: true }), { htmlTtl: 300 }).reason).toBe('set-cookie')
  })
  it('POST, redirecciones y errores no se cachean', () => {
    expect(edgeCachePolicy(req({ method: 'POST' }), { htmlTtl: 300 }).cacheable).toBe(false)
    expect(edgeCachePolicy(req({ status: 301 }), { htmlTtl: 300 }).cacheable).toBe(false)
    expect(edgeCachePolicy(req({ status: 500 }), { htmlTtl: 300 }).cacheable).toBe(false)
  })
  it('robots/sitemap y APIs públicas de lectura sí se cachean', () => {
    expect(edgeCachePolicy(req({ pathname: '/robots.txt', contentType: 'text/plain' })).cacheable).toBe(true)
    expect(edgeCachePolicy(req({ pathname: '/api/search/suggest', contentType: 'application/json' })).reason).toBe('public-api')
  })
  it('las opciones del entorno tienen topes', () => {
    expect(edgeCacheOptionsFromEnv({ CDN_HTML_TTL: '99999', CDN_API_TTL: 'x' })).toEqual({ htmlTtl: 600, apiTtl: 60, crawlTtl: 3600 })
  })
})

describe('HU-520 · cache-key injection', () => {
  it('no guarda respuestas con entrada fuera de la llave ni enlaces con token', () => {
    expect(edgeCachePolicy(req({ pathname: '/robots.txt', unkeyedInput: true })).reason).toBe('unkeyed-input')
    for (const q of ['?n=SOL-1&t=abc', '?token=x', '?sig=1', '?access_token=z', '?a=1&code=9'])
      expect(edgeCachePolicy(req({ search: q }), { htmlTtl: 300 }).reason).toBe('sensitive-param')
    expect(edgeCachePolicy(req({ search: '?page=2&sort=price' }), { htmlTtl: 300 }).cacheable).toBe(true)
  })
})
