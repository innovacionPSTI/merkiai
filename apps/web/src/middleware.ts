import { NextRequest, NextResponse } from 'next/server'
import { stackServerApp } from './stack'
import { consoleUrl } from './lib/console-url'
import { isCrossSiteMutation, generateNonce, corsDecision, corsHeaders, parseAllowedOrigins } from '@merkiai/tenancy/security'
import { contentSecurityPolicy } from './lib/csp'
import { edgeCachePolicy, edgeCacheOptionsFromEnv } from '@merkiai/tenancy/edge-cache'
import { resolveLocaleRoute, localizedPath, LOCALE_COOKIE, type LocaleConfig } from './lib/locale-routing'
import { resolveRequestId, REQUEST_ID_HEADER } from '@merkiai/tenancy/request-id'
import { continueTrace, formatTraceparent, TRACEPARENT_HEADER } from '@merkiai/tenancy/trace-context'
import { forwardedHostMismatch } from '@merkiai/tenancy/trusted-host'

/**
 * Middleware de Merkiai Web.
 *
 * 1. Modo mantenimiento: si está activo redirige todo a /maintenance
 *    (excepto la propia página, APIs y rutas de auth).
 *    El estado se cachea 60 s en memoria para no golpear la BD en cada request.
 *
 * 2. Auth guard: protege /account/* y redirige al login si no hay sesión.
 */

let maintenanceCache: { value: boolean; expiresAt: number } | null = null
const MAINTENANCE_TTL_MS = 60_000

// ── HU-113: redirects 301 por tenant (best-effort, cache en memoria por host) ──
type RedirectRule = { from_path: string; to_path: string; status_code: number }
const redirectsCache = new Map<string, { value: RedirectRule[]; expiresAt: number }>()
const REDIRECTS_TTL_MS = 60_000

/** Normaliza una ruta para comparar (igual criterio que normalizeFromPath en BD). */
function normPath(raw: string): string {
  let p = (raw ?? '').trim().split('#')[0].split('?')[0]
  if (!p.startsWith('/')) p = '/' + p
  p = p.replace(/\/{2,}/g, '/')
  if (p.length > 1) p = p.replace(/\/+$/, '')
  return p.toLowerCase()
}

async function getRedirects(baseUrl: string, host: string): Promise<RedirectRule[]> {
  const now = Date.now()
  const cached = redirectsCache.get(host)
  if (cached && cached.expiresAt > now) return cached.value
  try {
    const res = await fetch(`${baseUrl}/api/redirects`, { cache: 'no-store' })
    if (res.ok) {
      const { redirects } = await res.json()
      const value: RedirectRule[] = Array.isArray(redirects) ? redirects : []
      redirectsCache.set(host, { value, expiresAt: now + REDIRECTS_TTL_MS })
      return value
    }
  } catch {
    // no bloquear la navegación si la API falla
  }
  return []
}

// ── E28 · HU-462: configuración de idiomas por host (cache en memoria) ─────────
const localeCache = new Map<string, { value: LocaleConfig; expiresAt: number }>()
const LOCALES_TTL_MS = 60_000
const SINGLE: LocaleConfig = { defaultLocale: 'es-CO', locales: ['es-CO'], domains: [] }

async function getLocaleConfig(baseUrl: string, host: string): Promise<LocaleConfig> {
  const now = Date.now()
  const cached = localeCache.get(host)
  if (cached && cached.expiresAt > now) return cached.value
  try {
    const res = await fetch(`${baseUrl}/api/locales`, { cache: 'no-store' })
    if (res.ok) {
      const d = await res.json()
      const value: LocaleConfig = {
        defaultLocale: typeof d.defaultLocale === 'string' ? d.defaultLocale : 'es-CO',
        locales: Array.isArray(d.locales) && d.locales.length ? d.locales : ['es-CO'],
        domains: Array.isArray(d.domains) ? d.domains : [],
      }
      localeCache.set(host, { value, expiresAt: now + LOCALES_TTL_MS })
      return value
    }
  } catch {
    // sin configuración → un solo idioma (comportamiento histórico)
  }
  return SINGLE
}

/** Rutas de PÁGINA sujetas a idioma (no API, assets, handler ni archivos). */
function isLocalizablePage(pathname: string): boolean {
  if (pathname.startsWith('/api/') || pathname.startsWith('/_next') || pathname.startsWith('/handler') || pathname.startsWith('/archivos/')) return false
  if (pathname === '/maintenance' || pathname === '/servicio-pausado') return false
  return !/\.[a-z0-9]+$/i.test(pathname)
}

// ── HU-194: gate de suspensión por tenant (best-effort) ────────────────────────
// Solo activo si el control plane está configurado (CONSOLE_URL + secret);
// si no, no hace nada (single-tenant sin cambios).
// `found`: true = tenant resuelto · false = 404 definitivo (host sin tenant) ·
// null = desconocido (sin control plane o error transitorio → no redirigir).
type TenantResolution = { found: boolean | null; status: string | null; primaryDomain: string | null; subdomain: string | null }
const tenantStatusCache = new Map<string, { value: TenantResolution; expiresAt: number }>()
const TENANT_STATUS_TTL_MS = 30_000

async function resolveTenantInfo(host: string): Promise<TenantResolution> {
  const base = consoleUrl()
  const secret = process.env.INTERNAL_API_SECRET
  if (!base || !secret) return { found: null, status: null, primaryDomain: null, subdomain: null }
  const key = host.toLowerCase()
  const now = Date.now()
  const cached = tenantStatusCache.get(key)
  if (cached && cached.expiresAt > now) return cached.value
  try {
    const res = await fetch(
      `${base.replace(/\/$/, '')}/api/internal/resolve-tenant?host=${encodeURIComponent(key)}`,
      { headers: { 'x-internal-secret': secret }, cache: 'no-store' },
    )
    let value: TenantResolution
    if (res.ok) {
      const d = await res.json()
      value = { found: true, status: (d?.status as string) ?? null, primaryDomain: (d?.primaryDomain as string) ?? null, subdomain: (d?.subdomain as string) ?? null }
    } else if (res.status === 404) {
      value = { found: false, status: null, primaryDomain: null, subdomain: null } // host sin tenant (definitivo)
    } else {
      value = { found: null, status: null, primaryDomain: null, subdomain: null } // 401/5xx/etc → desconocido, no redirigir
    }
    tenantStatusCache.set(key, { value, expiresAt: now + TENANT_STATUS_TTL_MS })
    return value
  } catch {
    return { found: null, status: null, primaryDomain: null, subdomain: null }
  }
}

const ROOT_DOMAIN = process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? 'merkiai.com'

/** Hosts que NUNCA se redirigen (evita loop del apex/landing). */
const NO_REDIRECT_HOSTS = new Set(['merkiai.com'])

async function checkMaintenanceMode(baseUrl: string): Promise<boolean> {
  const now = Date.now()
  if (maintenanceCache && maintenanceCache.expiresAt > now) return maintenanceCache.value
  try {
    const res = await fetch(`${baseUrl}/api/maintenance-status`, { cache: 'no-store' })
    if (res.ok) {
      const { maintenance_mode } = await res.json()
      maintenanceCache = { value: !!maintenance_mode, expiresAt: now + MAINTENANCE_TTL_MS }
      return !!maintenance_mode
    }
  } catch {
    // No bloquear la navegación si la API falla
  }
  return false
}


/**
 * Hardening · CSRF por Origin (defensa en profundidad, además de SameSite y la
 * protección propia de las Server Actions): una petición a /api que muta estado
 * desde OTRO origen se rechaza. Server-to-server (sin Origin: webhooks, crons,
 * API interna) no se ve afectado.
 */
function crossSiteBlocked(request: NextRequest): NextResponse | null {
  const { pathname } = request.nextUrl
  if (!pathname.startsWith('/api/')) return null
  const host = request.headers.get('host')
  const origin = request.headers.get('origin')
  // HU-202 · CORS explícito: deny cross-origin por defecto; solo los orígenes de
  // `API_CORS_ALLOWED_ORIGINS` (sin comodines ni credenciales).
  const cors = corsDecision(origin, host, parseAllowedOrigins(process.env.API_CORS_ALLOWED_ORIGINS))
  if (request.method === 'OPTIONS' && cors.kind !== 'same-origin') {
    return cors.kind === 'allowed'
      ? new NextResponse(null, { status: 204, headers: corsHeaders(cors.origin) })
      : NextResponse.json({ error: 'Origen no permitido' }, { status: 403 })
  }
  if (cors.kind === 'allowed') return null
  if (isCrossSiteMutation(request.method, origin, host)) {
    return NextResponse.json({ error: 'Origen no permitido' }, { status: 403 })
  }
  return null
}

/** HU-202 · agrega las cabeceras CORS a la respuesta de un origen permitido. */
function withCors(request: NextRequest, res: NextResponse): NextResponse {
  if (!request.nextUrl.pathname.startsWith('/api/')) return res
  const host = request.headers.get('host')
  const cors = corsDecision(request.headers.get('origin'), host, parseAllowedOrigins(process.env.API_CORS_ALLOWED_ORIGINS))
  if (cors.kind === 'allowed') for (const [k, v] of Object.entries(corsHeaders(cors.origin))) res.headers.set(k, v)
  return res
}

async function route(request: NextRequest, reqHeaders: Headers): Promise<NextResponse> {
  const csrf = crossSiteBlocked(request)
  if (csrf) return csrf

  // ── E28 · HU-462: idioma por prefijo / dominio del mercado / elección guardada ──
  // `pathname` pasa a ser la ruta SIN prefijo; si hubo prefijo se reescribe al final.
  let pathname = request.nextUrl.pathname
  let rewriteTo: string | null = null
  let localeCfg: LocaleConfig = SINGLE
  let activeLocale: string | null = null
  const reqHost = request.nextUrl.host.toLowerCase().replace(/:\d+$/, '')
  if (isLocalizablePage(pathname)) {
    localeCfg = await getLocaleConfig(`${request.nextUrl.protocol}//${request.nextUrl.host}`, reqHost)
    const lr = resolveLocaleRoute({
      pathname, search: request.nextUrl.search, host: reqHost,
      cookieLocale: request.cookies.get(LOCALE_COOKIE)?.value ?? null, config: localeCfg,
    })
    if (lr.kind === 'redirect') return NextResponse.redirect(new URL(lr.location, request.url), lr.status)
    if (lr.kind === 'rewrite') { pathname = lr.path; rewriteTo = lr.path; activeLocale = lr.locale }
    else activeLocale = lr.locale
    if (activeLocale) reqHeaders.set('x-locale', activeLocale)
  }
  // E23 · HU-341 · ruta interna (tras quitar el prefijo de idioma) para resolver el sub-portal en el layout.
  reqHeaders.set('x-pathname', pathname.slice(0, 300))

  // Rutas inmunes al modo mantenimiento
  const bypassMaintenance =
    pathname === '/maintenance' ||
    pathname.startsWith('/api/') ||
    pathname.startsWith('/handler') ||
    pathname.startsWith('/_next') ||
    pathname.startsWith('/favicon')

  if (!bypassMaintenance) {
    const baseUrl = `${request.nextUrl.protocol}//${request.nextUrl.host}`

    // ── HU-113: redirects 301/302 definidos en el panel ──────────────────────
    // Se evalúan antes del modo mantenimiento y de la resolución de tenant: una
    // URL vieja debe resolver a la nueva aunque la tienda esté en mantenimiento.
    const host = request.nextUrl.host.toLowerCase().replace(/:\d+$/, '')
    const rules = await getRedirects(baseUrl, host)
    if (rules.length) {
      const from = normPath(pathname)
      const hit = rules.find((r) => r.from_path === from)
      if (hit) {
        // HU-462 · una regla aplica en cada idioma: el destino conserva el prefijo.
        const target = /^https?:\/\//i.test(hit.to_path)
          ? hit.to_path
          : new URL((activeLocale ? localizedPath(hit.to_path, activeLocale, reqHost, localeCfg) : hit.to_path) + request.nextUrl.search, request.url).toString()
        return NextResponse.redirect(target, hit.status_code === 302 ? 302 : 301)
      }
    }

    if (await checkMaintenanceMode(baseUrl)) {
      return NextResponse.redirect(new URL('/maintenance', request.url))
    }
  }

  // ── HU-157/HU-194: resolución de tenant por host ──────────────────────────
  if (
    !bypassMaintenance &&
    pathname !== '/servicio-pausado' &&
    !pathname.startsWith('/api/webhooks') // los webhooks deben seguir llegando
  ) {
    const host = request.nextUrl.host.toLowerCase().replace(/:\d+$/, '')
    const info = await resolveTenantInfo(host)

    // HU-157: host SIN tenant (404 definitivo) → landing en merkiai.com.
    // Solo con resolución definitiva (found === false); ante error/duda no se
    // redirige (fail-safe, no cortar tráfico). El apex nunca se redirige (loop).
    if (info.found === false && !NO_REDIRECT_HOSTS.has(host)) {
      return NextResponse.redirect('https://merkiai.com')
    }

    // HU-194: tenant suspendido/cancelado → "servicio pausado".
    if (info.status === 'suspended' || info.status === 'canceled') {
      return NextResponse.rewrite(new URL('/servicio-pausado', request.url), { request: { headers: reqHeaders } })
    }

    // HU-279: dominio canónico. Si el tenant tiene dominio propio y la tienda se
    // abre por su subdominio de plataforma (<sub>.merkiai.com), se redirige 301
    // al dominio propio para unificar canónicas, cookies y SEO. Las rutas /api/*
    // ya quedan excluidas (bypassMaintenance) → webhooks por subdominio siguen
    // funcionando. Nunca redirige si ya se está en el dominio propio.
    // EXCEPCIÓN: la vista previa del admin (cookie __merkiai_preview) debe
    // permanecer en el subdominio, porque el CSP frame-src del admin solo permite
    // *.merkiai.com (no el dominio propio). Sin esto, el preview del Constructor
    // se 301-redirige al dominio propio y el iframe queda bloqueado.
    const inPreview = request.cookies.has('__merkiai_preview')
    if (
      !inPreview &&
      info.found === true &&
      info.primaryDomain &&
      info.subdomain &&
      host === `${info.subdomain}.${ROOT_DOMAIN}` &&
      host !== info.primaryDomain
    ) {
      const url = new URL(request.url)
      url.host = info.primaryDomain
      url.port = ''
      url.protocol = 'https:'
      return NextResponse.redirect(url, 301)
    }
  }

  // Stack Auth handler: nunca proteger
  if (pathname.startsWith('/handler')) return NextResponse.next({ request: { headers: reqHeaders } })

  // Rutas protegidas: /account/*
  if (pathname.startsWith('/account')) {
    const user = await stackServerApp.getUser()
    if (!user) {
      const loginUrl = new URL('/login', request.url)
      loginUrl.searchParams.set('returnTo', request.nextUrl.pathname)
      return NextResponse.redirect(loginUrl)
    }
  }

  if (rewriteTo) {
    // HU-462 · se sirve la ruta sin prefijo con el locale en `x-locale`; la
    // elección queda en cookie para que los enlaces internos mantengan el idioma.
    const url = request.nextUrl.clone()
    url.pathname = rewriteTo
    const res = NextResponse.rewrite(url, { request: { headers: reqHeaders } })
    if (activeLocale) res.cookies.set(LOCALE_COOKIE, activeLocale, { path: '/', maxAge: 60 * 60 * 24 * 365, sameSite: 'lax' })
    return res
  }
  return NextResponse.next({ request: { headers: reqHeaders } })
}

/**
 * Hardening · CSP con nonce por petición: Next.js lee el nonce de la cabecera
 * `Content-Security-Policy` de la PETICIÓN y lo pone en sus propios scripts; el
 * layout lo toma de `x-nonce` para los scripts de Stack Auth. La misma política
 * se devuelve en la respuesta (todas las ramas: next, rewrite, redirect, 403).
 */
const EDGE_CACHE = edgeCacheOptionsFromEnv(process.env)

export async function middleware(request: NextRequest) {
  const nonce = generateNonce()
  const csp = contentSecurityPolicy(nonce)
  const reqHeaders = new Headers(request.headers)
  reqHeaders.set('x-nonce', nonce)
  // HU-463/462 · `x-locale` lo fija SOLO el middleware (nunca el cliente).
  reqHeaders.delete('x-locale')
  reqHeaders.delete('x-pathname')
  reqHeaders.set('Content-Security-Policy', csp)
  // HU-199 · id de correlación: el que llega (si es seguro) o uno nuevo; vuelve en la respuesta.
  const requestId = resolveRequestId(request.headers.get(REQUEST_ID_HEADER))
  reqHeaders.set(REQUEST_ID_HEADER, requestId)
  // HU-199 F2 · traza W3C: continúa la del cliente/balanceador o abre una nueva.
  const trace = continueTrace(request.headers.get(TRACEPARENT_HEADER))
  reqHeaders.set(TRACEPARENT_HEADER, formatTraceparent(trace))
  const res = withCors(request, await route(request, reqHeaders))
  res.headers.set('Content-Security-Policy', csp)
  res.headers.set(REQUEST_ID_HEADER, requestId)
  res.headers.set('traceresponse', formatTraceparent(trace))
  // HU-515 · caché de borde (Cloudflare) por comercio: solo lo público y anónimo;
  // todo lo demás queda `no-store` en el borde. El navegador no ve esta cabecera.
  const edge = edgeCachePolicy({
    method: request.method, pathname: request.nextUrl.pathname, search: request.nextUrl.search, host: request.nextUrl.host,
    cookieNames: request.cookies.getAll().map((c) => c.name), status: res.status,
    setsCookie: res.headers.has('set-cookie'), contentType: null,
    // HU-520 · un X-Forwarded-Host distinto del Host no entra en la llave → no se cachea.
    unkeyedInput: forwardedHostMismatch((n) => request.headers.get(n)),
  }, EDGE_CACHE)
  res.headers.set('CDN-Cache-Control', edge.cdnCacheControl)
  if (edge.cacheTag) res.headers.set('Cache-Tag', edge.cacheTag)
  return res
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
}
