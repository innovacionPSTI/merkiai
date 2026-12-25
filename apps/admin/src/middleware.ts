import { NextRequest, NextResponse } from 'next/server'
import { stackServerApp } from './stack'
import { isCrossSiteMutation, generateNonce, corsDecision, corsHeaders, parseAllowedOrigins } from '@merkiai/tenancy/security'
import { contentSecurityPolicy } from './lib/csp'
import { resolveRequestId, REQUEST_ID_HEADER } from '@merkiai/tenancy/request-id'
import { continueTrace, formatTraceparent, TRACEPARENT_HEADER } from '@merkiai/tenancy/trace-context'

/**
 * Middleware del panel admin Merkiai.
 *
 * Responsabilidades:
 * 1. Inyectar header x-pathname para que el layout pueda leer la ruta actual
 * 2. Bloquear /handler/sign-up (signup deshabilitado en admin)
 * 3. Redirigir usuarios no autenticados a /handler/sign-in
 *
 * La verificación de ROL ocurre en el layout (Server Component),
 * no aquí, para evitar limitaciones del runtime de edge con Supabase.
 */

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
  const { pathname } = request.nextUrl
  const csrf = crossSiteBlocked(request)
  if (csrf) return csrf

  // Inyectar pathname en headers para que el layout lo lea
  const requestHeaders = reqHeaders
  requestHeaders.set('x-pathname', pathname)

  // ── Bloquear sign-up ─────────────────────────────────────────────────────
  // El admin no permite auto-registro. Los usuarios solo puede crearlos el super_admin.
  if (pathname === '/handler/sign-up' || pathname.startsWith('/handler/sign-up/')) {
    return NextResponse.redirect(new URL('/login', request.url))
  }

  // ── Login branded + rutas del handler (password-reset, etc.): públicas ────
  if (pathname === '/login' || pathname.startsWith('/handler')) {
    return NextResponse.next({ request: { headers: requestHeaders } })
  }

  // ── Página de no-autorizado: permitir siempre ─────────────────────────────
  if (pathname === '/no-autorizado') {
    return NextResponse.next({ request: { headers: requestHeaders } })
  }

  // ── API interna (server-to-server): NO exigir sesión aquí ──────────────────
  // Estos endpoints (p.ej. /api/internal/owners, HU-209) autentican con
  // `x-internal-secret` en la propia ruta. Si el middleware exigiera sesión,
  // redirigiría el POST del control plane a /login (307) y el perfil nunca se
  // crearía — sin error visible. Dejar pasar y que la ruta valide el secreto.
  if (pathname.startsWith('/api/internal')) {
    return NextResponse.next({ request: { headers: requestHeaders } })
  }

  // ── API pública v1 (HU-165): autentica con llave de API en la propia ruta ───
  if (pathname.startsWith('/api/v1/')) {
    return NextResponse.next({ request: { headers: requestHeaders } })
  }

  // ── Verificar sesión Stack Auth ───────────────────────────────────────────
  const user = await stackServerApp.getUser()
  if (!user) {
    const signInUrl = new URL('/login', request.url)
    signInUrl.searchParams.set('after_auth_return_to', pathname)
    return NextResponse.redirect(signInUrl)
  }

  return NextResponse.next({ request: { headers: requestHeaders } })
}

/**
 * Hardening · CSP con nonce por petición: Next.js lee el nonce de la cabecera
 * `Content-Security-Policy` de la PETICIÓN y lo pone en sus propios scripts; el
 * layout lo toma de `x-nonce` para los scripts de Stack Auth. La misma política
 * se devuelve en la respuesta (todas las ramas: next, rewrite, redirect, 403).
 */
export async function middleware(request: NextRequest) {
  const nonce = generateNonce()
  const csp = contentSecurityPolicy(nonce)
  const reqHeaders = new Headers(request.headers)
  reqHeaders.set('x-nonce', nonce)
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
  return res
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico).*)',
  ],
}
