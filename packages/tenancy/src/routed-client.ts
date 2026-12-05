/**
 * HU-438 · Fábrica única de conexiones por tenant (compartida o dedicada).
 *
 * Problema: los clientes del plano de tienda (`getAdminDb`, `getMachineDb`,
 * `getTenantDb`, …) son **síncronos** (511 call sites) pero el destino de un
 * tenant dedicado se resuelve de forma **asíncrona** (control plane + KMS).
 *
 * Solución: el cliente se crea síncrono contra el clúster compartido y se
 * enruta **en el primer request**: un `fetch` propio espera el destino del
 * tenant y, si es dedicado, reescribe el origen de la URL y la `apikey`; el
 * `accessToken` firma con el JWT secret del destino. Los call sites no cambian.
 *
 * Fail-closed: si el destino no se puede resolver, el request falla (nunca cae
 * al compartido). Un tenant dedicado sin `jwtSecret` propio también falla.
 *
 * Limitación conocida: Realtime (websocket) no pasa por `fetch`; el plano de
 * tienda no lo usa en servidor.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { mintTenantJwt } from './jwt'
import type { SupabaseRole } from './types'

/** Destino de datos de un tenant (sin service key: el plano de tienda no la usa). */
export interface RoutedTarget {
  url: string
  anonKey: string
  jwtSecret?: string
}

/** Resuelve el destino de un tenant. `null` = clúster compartido. */
export type TargetResolver = (tenantId: string) => Promise<RoutedTarget | null>

export interface RoutedClientOptions {
  /** Clúster compartido (globals de env). */
  shared: { url: string; anonKey: string; jwtSecret?: string }
  tenantId: string
  /** `sub` del JWT (usuario, o id de máquina/panel). */
  userId: string
  role?: SupabaseRole
  /** Claims extra (p. ej. `{ is_admin: true }`). */
  claims?: Record<string, unknown>
  /**
   * Destino ya conocido (p. ej. resuelto por host): `null` = compartido,
   * objeto = dedicado. Si se omite (`undefined`), se usa `resolveTarget`.
   */
  target?: RoutedTarget | null
  /** Resolver del destino por tenantId. Sin él (y sin `target`) → compartido. */
  resolveTarget?: TargetResolver
  /** Inyectable para pruebas. */
  fetch?: typeof fetch
}

function originOf(url: string): string {
  return new URL(url).origin
}

/** Reescribe `input` del origen compartido al del destino (conserva ruta y query). */
export function rewriteUrl(input: string, sharedUrl: string, targetUrl: string): string {
  const from = originOf(sharedUrl)
  if (!input.startsWith(from)) return input
  return originOf(targetUrl) + input.slice(from.length)
}

export function createRoutedTenantClient<Schema = any>(opts: RoutedClientOptions): SupabaseClient<Schema> {
  const { shared, tenantId, userId, role = 'authenticated', claims } = opts
  if (!shared.url || !shared.anonKey) {
    throw new Error('[tenancy] createRoutedTenantClient requiere url y anonKey del compartido')
  }
  if (!tenantId) throw new Error('[tenancy] createRoutedTenantClient requiere tenantId')
  const baseFetch = opts.fetch ?? fetch

  // Destino memoizado por cliente; un fallo NO se memoiza (reintento en el siguiente request).
  let pending: Promise<RoutedTarget | null> | null = null
  const getTarget = (): Promise<RoutedTarget | null> => {
    if (opts.target !== undefined) return Promise.resolve(opts.target)
    if (!opts.resolveTarget) return Promise.resolve(null)
    if (!pending) {
      pending = opts.resolveTarget(tenantId).catch((e) => {
        pending = null
        throw new Error(`[tenancy] destino del tenant ${tenantId} no resuelto (fail-closed): ${e instanceof Error ? e.message : String(e)}`)
      })
    }
    return pending
  }

  const routedFetch: typeof fetch = async (input, init) => {
    const target = await getTarget()
    if (!target) return baseFetch(input, init)
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const url = rewriteUrl(raw, shared.url, target.url)
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
    if (headers.get('apikey') === shared.anonKey) headers.set('apikey', target.anonKey)
    return baseFetch(url, { ...init, headers })
  }

  return createClient<Schema>(shared.url, shared.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: routedFetch },
    accessToken: async () => {
      const target = await getTarget()
      const secret = target ? target.jwtSecret : shared.jwtSecret
      if (!secret) {
        throw new Error(
          target
            ? `[tenancy] tenant dedicado ${tenantId} sin llave de firma propia (jwtSecret: JWK o legacy secret) (fail-closed)`
            : '[tenancy] llave de firma requerida: SUPABASE_JWT_PRIVATE_KEY o SUPABASE_JWT_SECRET (fail-closed)',
        )
      }
      return mintTenantJwt({ userId, tenantId, secret, role, claims })
    },
  })
}

export interface ControlPlaneResolverOptions {
  /** URL base de la consola (`CONSOLE_URL`). */
  baseUrl?: string
  /** `INTERNAL_API_SECRET`. */
  secret?: string
  /** TTL de la caché por tenant (ms). Default 60 s. */
  ttlMs?: number
  fetch?: typeof fetch
  now?: () => number
}

/**
 * Resolver contra el control plane: `GET /api/internal/tenants/{id}/db-target`.
 * Caché por instancia con TTL (incluye "compartido") y deduplicación de
 * requests en vuelo. Los errores no se cachean y se propagan (fail-closed).
 *
 * Sin `baseUrl`/`secret` (desarrollo single-tenant) → siempre compartido.
 */
export function createControlPlaneTargetResolver(o: ControlPlaneResolverOptions): TargetResolver {
  const ttl = o.ttlMs ?? 60_000
  const now = o.now ?? Date.now
  const doFetch = o.fetch ?? fetch
  const cache = new Map<string, { value: RoutedTarget | null; exp: number }>()
  const inflight = new Map<string, Promise<RoutedTarget | null>>()

  return async (tenantId) => {
    if (!o.baseUrl || !o.secret) return null
    const hit = cache.get(tenantId)
    if (hit && hit.exp > now()) return hit.value
    const running = inflight.get(tenantId)
    if (running) return running

    const p = (async () => {
      const url = `${o.baseUrl!.replace(/\/$/, '')}/api/internal/tenants/${encodeURIComponent(tenantId)}/db-target`
      const res = await doFetch(url, { headers: { 'x-internal-secret': o.secret! }, cache: 'no-store' } as RequestInit)
      if (!res.ok) throw new Error(`control plane ${res.status}`)
      const d = (await res.json()) as { target?: RoutedTarget | null }
      const t = d?.target ?? null
      if (t && (!t.url || !t.anonKey)) throw new Error('destino dedicado incompleto')
      const value = t ? { url: t.url, anonKey: t.anonKey, jwtSecret: t.jwtSecret } : null
      cache.set(tenantId, { value, exp: now() + ttl })
      return value
    })().finally(() => inflight.delete(tenantId))
    inflight.set(tenantId, p)
    return p
  }
}
