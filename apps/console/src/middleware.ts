import { NextRequest, NextResponse } from 'next/server'
import { stackServerApp } from './stack'
import { isCrossSiteMutation, generateNonce } from '@merkiai/tenancy/security'
import { contentSecurityPolicy } from './lib/csp'
import { resolveRequestId, REQUEST_ID_HEADER } from '@merkiai/tenancy/request-id'
import { continueTrace, formatTraceparent, TRACEPARENT_HEADER } from '@merkiai/tenancy/trace-context'

/**
 * Middleware del control plane.
 *  - `/handler/*` (Stack Auth) y `/api/internal/*` (máquina-a-máquina, gated por
 *    `x-internal-secret`) pasan sin sesión.
 *  - `/api/billing/*` (webhooks del proveedor de cobro; autenticados por firma HMAC)
 *    pasa sin sesión.
 *  - El resto (consola) exige sesión Stack Auth; el permiso `platform:operate`
 *    se verifica en el server component (`requirePlatformOperator`).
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
  if (isCrossSiteMutation(request.method, request.headers.get('origin'), host)) {
    return NextResponse.json({ error: 'Origen no permitido' }, { status: 403 })
  }
  return null
}

async function route(request: NextRequest, reqHeaders: Headers): Promise<NextResponse> {
  const { pathname } = request.nextUrl
  const csrf = crossSiteBlocked(request)
  if (csrf) return csrf

  if (pathname === '/login' || pathname.startsWith('/handler') || pathname.startsWith('/api/internal') || pathname.startsWith('/api/billing/')) {
    return NextResponse.next({ request: { headers: reqHeaders } })
  }

  const user = await stackServerApp.getUser()
  if (!user) {
    const signInUrl = new URL('/login', request.url)
    signInUrl.searchParams.set('after_auth_return_to', pathname)
    return NextResponse.redirect(signInUrl)
  }
  return NextResponse.next({ request: { headers: reqHeaders } })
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
  const res = await route(request, reqHeaders)
  res.headers.set('Content-Security-Policy', csp)
  res.headers.set(REQUEST_ID_HEADER, requestId)
  res.headers.set('traceresponse', formatTraceparent(trace))
  return res
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
}
