/**
 * E17 · HU-198 · Contexto de tenant FIRMADO entre procesos.
 *
 * Cuando un proceso le pide a otro que trabaje sobre una tienda (la consola al
 * panel en los barridos, un futuro servicio extraído), el `tenant_id` no viaja
 * como dato suelto: viaja en un token corto firmado con HMAC-SHA256
 * (`v1.<payload>.<firma>`, base64url) con audiencia y vencimiento. El receptor lo
 * verifica antes de tocar datos y vuelve a fijar el contexto en su propia
 * conexión (cliente RLS con JWT de la tienda / `withTenant` con GUC). Sin un
 * token válido la operación se rechaza (fail-closed).
 *
 * Web Crypto: funciona igual en Node, Edge y navegadores de prueba.
 */
import { MissingTenantContextError } from './context'

export const TENANT_CONTEXT_HEADER = 'x-merkiai-tenant-context'
const VERSION = 'v1'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface TenantContextClaims {
  /** Tienda sobre la que se opera. */
  tid: string
  /** Proceso o servicio destinatario (p. ej. `admin`). */
  aud: string
  /** Emitido y vence (segundos Unix). */
  iat: number
  exp: number
  /** Correlación para trazas (HU-199). */
  cid?: string
}

// Codificador perezoso: el módulo se importa también en entornos sin TextEncoder global (jsdom).
const enc = { encode: (s: string) => new TextEncoder().encode(s) }

function b64url(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromB64url(s: string): Uint8Array {
  const pad = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)
  const bin = atob(pad)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

async function hmac(secret: string, data: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(data)))
}

function safeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let d = 0
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]
  return d === 0
}

function assertSecret(secret: string | undefined): asserts secret is string {
  if (!secret || secret.length < 24) throw new MissingTenantContextError('secreto de contexto ausente o débil (mín. 24 caracteres)')
}

/** Firma el contexto de una tienda para otro proceso (vence en `ttlSec`, 2 min por defecto). */
export async function signTenantContext(
  input: { tenantId: string; audience: string; correlationId?: string | null; ttlSec?: number; now?: number },
  secret: string | undefined,
): Promise<string> {
  assertSecret(secret)
  if (!UUID.test(input.tenantId)) throw new MissingTenantContextError('tenant inválido')
  const iat = Math.floor((input.now ?? Date.now()) / 1000)
  const claims: TenantContextClaims = { tid: input.tenantId.toLowerCase(), aud: input.audience, iat, exp: iat + Math.max(5, Math.min(3600, input.ttlSec ?? 120)), ...(input.correlationId ? { cid: String(input.correlationId).slice(0, 128) } : {}) }
  const payload = b64url(enc.encode(JSON.stringify(claims)))
  const body = `${VERSION}.${payload}`
  return `${body}.${b64url(await hmac(secret, body))}`
}

/**
 * Verifica un contexto firmado. Fail-closed: lanza `MissingTenantContextError` si
 * falta, está mal formado, la firma no coincide, venció o es para otra audiencia.
 */
export async function verifyTenantContext(
  token: string | null | undefined,
  secret: string | undefined,
  opts: { audience: string; now?: number; leewaySec?: number },
): Promise<{ tenantId: string; correlationId: string | null }> {
  assertSecret(secret)
  if (!token) throw new MissingTenantContextError('contexto de tenant ausente')
  const parts = String(token).split('.')
  if (parts.length !== 3 || parts[0] !== VERSION) throw new MissingTenantContextError('contexto de tenant mal formado')
  const expected = await hmac(secret, `${parts[0]}.${parts[1]}`)
  let given: Uint8Array
  try { given = fromB64url(parts[2]) } catch { throw new MissingTenantContextError('contexto de tenant mal formado') }
  if (!safeEqual(expected, given)) throw new MissingTenantContextError('firma del contexto de tenant inválida')
  let claims: TenantContextClaims
  try { claims = JSON.parse(new TextDecoder().decode(fromB64url(parts[1]))) } catch { throw new MissingTenantContextError('contexto de tenant mal formado') }
  const now = Math.floor((opts.now ?? Date.now()) / 1000)
  const leeway = opts.leewaySec ?? 30
  if (claims.aud !== opts.audience) throw new MissingTenantContextError('contexto de tenant para otra audiencia')
  if (!(claims.exp + leeway >= now) || claims.iat - leeway > now) throw new MissingTenantContextError('contexto de tenant vencido')
  if (!UUID.test(String(claims.tid))) throw new MissingTenantContextError('tenant inválido')
  return { tenantId: claims.tid, correlationId: claims.cid ?? null }
}

/** Firma varios tenants a la vez (barridos de la consola). */
export async function signTenantContexts(tenantIds: string[], secret: string | undefined, audience: string, correlationId?: string | null): Promise<string[]> {
  return Promise.all(tenantIds.filter((t) => UUID.test(t)).map((tenantId) => signTenantContext({ tenantId, audience, correlationId, ttlSec: 600 }, secret)))
}

/**
 * Verifica una lista de contextos firmados y devuelve solo los tenants válidos
 * (los inválidos se descartan e informan en `rejected`).
 */
export async function verifyTenantContexts(tokens: unknown, secret: string | undefined, audience: string, now?: number): Promise<{ tenantIds: string[]; rejected: number }> {
  const list = Array.isArray(tokens) ? tokens.filter((x): x is string => typeof x === 'string').slice(0, 5000) : []
  const ok = new Set<string>()
  let rejected = 0
  for (const tk of list) {
    try { ok.add((await verifyTenantContext(tk, secret, { audience, now })).tenantId) } catch { rejected++ }
  }
  return { tenantIds: [...ok], rejected }
}
