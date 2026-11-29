/**
 * HU-444 · Contexto de tenant para RLS SIN PostgREST (`withTenant`).
 *
 * Con la API REST de Supabase, PostgREST convierte el JWT en el contexto de la
 * transacción (`role` + `request.jwt.claims`) y las políticas RLS leen
 * `auth.jwt()`. Si una celda se consulta con un driver directo (Neon, RDS,
 * Aurora, `pg`), este helper reproduce ese mismo contexto por transacción, de
 * modo que las MISMAS políticas aíslan igual:
 *
 *   begin
 *   select set_config('request.jwt.claims', <json>, true)   -- local a la tx
 *   select set_config('request.jwt.claim.sub',  <sub>,  true) -- auth.uid() legado
 *   select set_config('request.jwt.claim.role', <role>, true)
 *   set local role <anon|authenticated|service_role>
 *   … fn(conn) …
 *   commit   (rollback si fn lanza)
 *
 * Todo es LOCAL a la transacción: una conexión reutilizada (pool) no hereda el
 * tenant anterior. `service_role` (omite RLS) exige `allowServiceRole: true`.
 *
 * Driver-agnóstico: `conn` solo necesita `query(text, params)` (forma de `pg`).
 */
import type { SupabaseRole } from './types'

/** Subconjunto mínimo de un cliente SQL (compatible con `pg.Client`/`PoolClient`). */
export interface SqlClient {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  query(text: string, params?: unknown[]): Promise<{ rows: any[] }>
}

export type DbRole = SupabaseRole | 'service_role'

export interface TenantContextOptions {
  /** Rol de Postgres de la transacción. */
  role: DbRole
  /** Tenant activo. Obligatorio para `anon` y `authenticated`. */
  tenantId?: string
  /** `sub` del JWT (usuario o id de máquina). */
  userId?: string
  /** Claims extra (p. ej. `{ is_admin: true }`). No pueden sobreescribir role/tenant_id/sub. */
  claims?: Record<string, unknown>
  /** Requerido para usar `service_role` (omite RLS): solo islas sin sesión. */
  allowServiceRole?: boolean
}

const ROLES: readonly DbRole[] = ['anon', 'authenticated', 'service_role']

/** Claims que verá `auth.jwt()` dentro de la transacción. PURO. */
export function buildJwtClaims(opts: TenantContextOptions): Record<string, unknown> {
  if (!ROLES.includes(opts.role)) throw new Error(`[tenancy] withTenant: rol no permitido: ${String(opts.role)}`)
  if (opts.role === 'service_role') {
    if (!opts.allowServiceRole) throw new Error('[tenancy] withTenant: service_role requiere allowServiceRole (omite RLS)')
  } else if (!opts.tenantId) {
    throw new Error('[tenancy] withTenant: tenantId requerido para anon/authenticated (fail-closed)')
  }
  return {
    ...(opts.claims ?? {}),
    role: opts.role,
    ...(opts.tenantId ? { tenant_id: opts.tenantId } : {}),
    ...(opts.userId ? { sub: opts.userId } : {}),
  }
}

/**
 * Ejecuta `fn` dentro de una transacción con el contexto de tenant/rol fijado
 * para la RLS. Devuelve lo que devuelva `fn`; si lanza, hace rollback y relanza.
 */
export async function withTenant<T>(conn: SqlClient, opts: TenantContextOptions, fn: (tx: SqlClient) => Promise<T>): Promise<T> {
  const claims = buildJwtClaims(opts) // valida antes de abrir la transacción
  await conn.query('begin')
  try {
    await conn.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)])
    await conn.query("select set_config('request.jwt.claim.sub', $1, true)", [opts.userId ?? ''])
    await conn.query("select set_config('request.jwt.claim.role', $1, true)", [opts.role])
    // `set role` no admite parámetros: el rol viene de una lista blanca (buildJwtClaims).
    await conn.query(`set local role ${opts.role}`)
    const result = await fn(conn)
    await conn.query('commit')
    return result
  } catch (e) {
    try { await conn.query('rollback') } catch { /* conexión rota: el error original manda */ }
    throw e
  }
}
