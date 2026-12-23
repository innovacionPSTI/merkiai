/**
 * HU-515 · Política de caché de borde (Cloudflare) del storefront, por comercio.
 *
 * PURA y apta para el runtime edge (la usa el middleware de `apps/web`). Decide la
 * cabecera `CDN-Cache-Control` (Cloudflare la respeta y NO la ve el navegador ni la
 * pisa Next.js) para cada respuesta:
 *   - Cacheable en el borde solo lo público y anónimo: robots/sitemap, APIs de
 *     lectura sin datos personales y, si se activa, el HTML de páginas públicas.
 *   - Todo lo demás se marca explícitamente `no-store` en el borde, para que una
 *     regla «cachear todo» nunca guarde una cuenta, un carrito o un checkout.
 * La llave de caché de Cloudflare incluye el host → cada comercio tiene su propia
 * copia (`Cache-Tag` con el host permite purgar por comercio).
 *
 * HTML: el CSP usa un nonce por petición; cachear HTML reutiliza el nonce durante
 * el TTL. Por eso el HTML va APAGADO por defecto (`htmlTtl = 0`) y se activa por
 * ambiente con un TTL corto, conociendo ese costo (ver docs/CDN-CLOUDFLARE.md).
 */

export interface EdgeCacheRequest {
  method: string
  pathname: string
  search?: string
  host: string
  cookieNames: string[]
  /** Respuesta: estado y si escribe cookies (Set-Cookie). */
  status: number
  setsCookie: boolean
  contentType?: string | null
  /**
   * HU-520 · la petición trae cabeceras que la llave de caché NO incluye pero que
   * podrían cambiar la respuesta (p. ej. `X-Forwarded-Host` distinto de `Host`).
   * Esa respuesta nunca se guarda (anti cache-key injection).
   */
  unkeyedInput?: boolean
}

export interface EdgeCacheOptions {
  /** TTL de borde del HTML público (segundos). 0 = no cachear HTML. */
  htmlTtl?: number
  /** TTL de las APIs públicas de lectura y archivos de rastreo. */
  apiTtl?: number
  crawlTtl?: number
}

export interface EdgeCacheDecision {
  cacheable: boolean
  reason: string
  /** Valor para `CDN-Cache-Control`. */
  cdnCacheControl: string
  /** Etiqueta de purga por comercio (solo si es cacheable). */
  cacheTag: string | null
}

/** Prefijos que nunca se cachean en el borde (sesión, compra, panel, integraciones). */
export const PRIVATE_PREFIXES = [
  '/account', '/cuenta', '/login', '/registro', '/signup', '/handler', '/checkout', '/carrito', '/cart',
  '/pedido', '/order', '/pagar', '/pagar-saldo', '/archivos', '/servicio-pausado', '/maintenance', '/api/',
]
/** APIs públicas de lectura (sin datos del visitante) que sí se cachean. */
export const PUBLIC_API = ['/api/search/suggest', '/api/locales']
const CRAWL = new Set(['/robots.txt', '/sitemap.xml'])

export const SENSITIVE_PARAM = /(^|&)(preview|draft|token|t|key|sig|signature|code|auth|access_token|reset)=/i

const SESSION_COOKIE = /^(stack-|__merkiai_preview|__session|sb-)/

export const normalizeHost = (h: string) => h.toLowerCase().replace(/:\d+$/, '').replace(/[^a-z0-9.-]/g, '')

const noStore = (reason: string): EdgeCacheDecision => ({ cacheable: false, reason, cdnCacheControl: 'no-store', cacheTag: null })
const store = (ttl: number, host: string, reason: string): EdgeCacheDecision => ({
  cacheable: true, reason,
  cdnCacheControl: `public, max-age=${ttl}, stale-while-revalidate=${Math.max(ttl, 60)}, stale-if-error=86400`,
  cacheTag: `host:${normalizeHost(host)}`,
})

export function edgeCachePolicy(r: EdgeCacheRequest, o: EdgeCacheOptions = {}): EdgeCacheDecision {
  const method = r.method.toUpperCase()
  if (method !== 'GET' && method !== 'HEAD') return noStore('method')
  if (r.status !== 200) return noStore('status')
  if (r.setsCookie) return noStore('set-cookie')
  if (!normalizeHost(r.host)) return noStore('host')
  if (r.unkeyedInput) return noStore('unkeyed-input')
  // Rutas con prefijo de idioma (`/en/checkout`) se evalúan sin el prefijo.
  const path = (r.pathname || '/').replace(/^\/[a-z]{2}(?:-[A-Za-z]{2})?(?=\/|$)/, '') || '/'
  if (CRAWL.has(path)) return (o.crawlTtl ?? 3600) > 0 ? store(o.crawlTtl ?? 3600, r.host, 'crawl') : noStore('crawl-off')
  if (PUBLIC_API.some((p) => path === p)) return (o.apiTtl ?? 60) > 0 ? store(o.apiTtl ?? 60, r.host, 'public-api') : noStore('api-off')
  if (PRIVATE_PREFIXES.some((p) => path === p.replace(/\/$/, '') || path.startsWith(p.endsWith('/') ? p : `${p}/`) || path === p)) return noStore('private-path')
  if (r.cookieNames.some((c) => SESSION_COOKIE.test(c))) return noStore('session')
  // HU-520 · parámetros que llevan credenciales o enlaces privados (vista previa,
  // seguimiento con token `t`, firmas): nunca se guardan en el borde.
  if (SENSITIVE_PARAM.test((r.search ?? '').replace(/^\?/, ''))) return noStore('sensitive-param')
  const ttl = o.htmlTtl ?? 0
  if (ttl <= 0) return noStore('html-off')
  if (r.contentType && !/text\/html/i.test(r.contentType)) return noStore('content-type')
  return store(ttl, r.host, 'html')
}

/** Lee los TTL del entorno (`CDN_HTML_TTL`, `CDN_API_TTL`, `CDN_CRAWL_TTL`), con topes sensatos. */
export function edgeCacheOptionsFromEnv(env: Record<string, string | undefined>): EdgeCacheOptions {
  const n = (v: string | undefined, def: number, max: number) => { const x = Number(v); return Number.isFinite(x) && x >= 0 ? Math.min(Math.floor(x), max) : def }
  return { htmlTtl: n(env.CDN_HTML_TTL, 0, 600), apiTtl: n(env.CDN_API_TTL, 60, 600), crawlTtl: n(env.CDN_CRAWL_TTL, 3600, 86400) }
}
