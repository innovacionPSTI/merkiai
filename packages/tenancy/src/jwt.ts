/**
 * Emisión y verificación del JWT de Supabase con el claim `tenant_id`.
 *
 * Estrategia primaria de aislamiento (ADR-001): el plano de tienda firma un JWT
 * con el tenant activo y lo pasa a Supabase por el callback `accessToken`; las
 * políticas RLS filtran por `auth.jwt() ->> 'tenant_id'`.
 *
 * HU-446 · Material de firma polimórfico (`secret`):
 *  - **Llave asimétrica** (camino soportado por Supabase, *JWT Signing Keys*): un
 *    JWK privado en JSON (`{"kty":"EC","crv":"P-256",…,"d":…,"kid":…}` o RSA). Se
 *    firma ES256/RS256 con `kid` en la cabecera; Supabase verifica por `kid`.
 *  - **Legacy JWT secret** (compatibilidad): cualquier otro string → HS256.
 * Nunca se mezclan: el tipo de material decide el `alg` del token completo.
 * La llave privada vive solo en el vault/variables de servidor (AC-5).
 */
import { SignJWT, jwtVerify, importJWK, type JWK, type KeyLike } from 'jose'
import type { SupabaseRole, TenantJwtClaims } from './types'

export interface MintTenantJwtParams {
  /** Id del usuario autenticado, o un id de sesión anónima para el storefront. */
  userId: string
  /** Tenant activo, previamente verificado como membresía del usuario (si aplica). */
  tenantId: string
  /**
   * Material de firma (server-only): JWK privado en JSON (ES256/RS256, HU-446)
   * o el Legacy JWT secret de Supabase (HS256). Ver `tenantSigningKeyFromEnv`.
   */
  secret: string
  /**
   * Rol de Postgres. `authenticated` (default) para usuarios con sesión;
   * `anon` para el storefront público (lectura de catálogo por tenant).
   */
  role?: SupabaseRole
  /** Vigencia del token. Por defecto '1h'. */
  expiresIn?: string
  /**
   * Claims adicionales a incrustar en el JWT (p. ej. `{ is_admin: true }` para el
   * panel de administración, que las políticas RLS leen con `auth.jwt()->>'is_admin'`).
   * No puede sobreescribir `role`/`tenant_id`.
   */
  claims?: Record<string, unknown>
}

type AsymAlg = 'ES256' | 'RS256'
type Signing =
  | { alg: 'HS256'; signKey: Uint8Array; verifyKey: Uint8Array }
  | { alg: AsymAlg; kid: string; signKey: KeyLike | Uint8Array; verifyKey: KeyLike | Uint8Array }

const cache = new Map<string, Promise<Signing>>()

/** `true` si el material es un JWK (JSON) y no un secreto HS256. */
export function isJwkMaterial(material: string): boolean {
  return material.trimStart().startsWith('{')
}

function algFor(jwk: JWK): AsymAlg {
  if (jwk.kty === 'EC') {
    if (jwk.crv !== 'P-256') throw new Error('[tenancy] JWK EC debe usar la curva P-256 (ES256)')
    return 'ES256'
  }
  if (jwk.kty === 'RSA') return 'RS256'
  throw new Error(`[tenancy] tipo de JWK no soportado para firmar: ${String(jwk.kty)}`)
}

async function buildSigning(material: string): Promise<Signing> {
  if (!material) {
    // Fail-closed: sin material no se puede firmar un token de confianza.
    throw new Error('[tenancy] llave de firma vacía (SUPABASE_JWT_PRIVATE_KEY o SUPABASE_JWT_SECRET): no se puede firmar el JWT de tenant')
  }
  if (!isJwkMaterial(material)) {
    const k = new TextEncoder().encode(material)
    return { alg: 'HS256', signKey: k, verifyKey: k }
  }
  let jwk: JWK
  try {
    jwk = JSON.parse(material) as JWK
  } catch {
    throw new Error('[tenancy] SUPABASE_JWT_PRIVATE_KEY no es un JWK JSON válido')
  }
  const alg = algFor(jwk)
  if (!jwk.d) throw new Error('[tenancy] el JWK de firma debe ser la llave PRIVADA (falta "d")')
  if (!jwk.kid) throw new Error('[tenancy] el JWK de firma requiere "kid" (SUPABASE_JWT_KID)')
  // La parte pública (sin componentes privados) para verificar.
  const { d: _d, p: _p, q: _q, dp: _dp, dq: _dq, qi: _qi, oth: _oth, ...pub } = jwk as JWK & { oth?: unknown }
  void _d; void _p; void _q; void _dp; void _dq; void _qi; void _oth
  const [signKey, verifyKey] = await Promise.all([importJWK(jwk, alg), importJWK(pub as JWK, alg)])
  return { alg, kid: jwk.kid, signKey, verifyKey }
}

function signingFor(material: string): Promise<Signing> {
  let p = cache.get(material)
  if (!p) {
    p = buildSigning(material)
    // No cachear errores: una config corregida debe tomar efecto.
    p.catch(() => cache.delete(material))
    cache.set(material, p)
  }
  return p
}

/**
 * HU-446 · Material de firma del clúster compartido desde el entorno.
 * Prioridad: `SUPABASE_JWT_PRIVATE_KEY` (JWK privado; `SUPABASE_JWT_KID` lo
 * completa si el JWK no trae `kid`) → `SUPABASE_JWT_SECRET` (legacy, HS256).
 * Devuelve `undefined` si no hay ninguno (los llamadores fallan cerrado).
 */
export function tenantSigningKeyFromEnv(env: Record<string, string | undefined>): string | undefined {
  const priv = env.SUPABASE_JWT_PRIVATE_KEY?.trim()
  if (priv) {
    const kid = env.SUPABASE_JWT_KID?.trim()
    if (!kid) return priv
    try {
      const jwk = JSON.parse(priv) as JWK
      return JSON.stringify({ ...jwk, kid: jwk.kid ?? kid })
    } catch {
      return priv // el error de formato lo reporta la firma (fail-closed)
    }
  }
  return env.SUPABASE_JWT_SECRET || undefined
}

/**
 * Firma un JWT de Supabase con `sub`, `role: 'authenticated'` y `tenant_id`.
 * El llamador DEBE haber verificado antes que el usuario pertenece al tenant.
 */
export async function mintTenantJwt(params: MintTenantJwtParams): Promise<string> {
  const { userId, tenantId, secret, role = 'authenticated', expiresIn = '1h', claims = {} } = params
  if (!userId) throw new Error('[tenancy] userId requerido para firmar el JWT')
  if (!tenantId) throw new Error('[tenancy] tenantId requerido para firmar el JWT')

  // `role` y `tenant_id` mandan (no se pueden sobreescribir por `claims`).
  const signing = await signingFor(secret)
  const header = signing.alg === 'HS256' ? { alg: 'HS256', typ: 'JWT' } : { alg: signing.alg, kid: signing.kid, typ: 'JWT' }
  return new SignJWT({ ...claims, role, tenant_id: tenantId })
    .setProtectedHeader(header)
    .setSubject(userId)
    .setAudience('authenticated')
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(signing.signKey)
}

/**
 * Verifica un JWT de tenant y devuelve sus claims tipados.
 * Lanza si la firma es inválida, expiró o falta `tenant_id` (fail-closed).
 */
export async function verifyTenantJwt(token: string, secret: string): Promise<TenantJwtClaims> {
  const signing = await signingFor(secret)
  // Solo se acepta el alg del material configurado (sin confusión de algoritmos).
  const { payload, protectedHeader } = await jwtVerify(token, signing.verifyKey, { algorithms: [signing.alg] })
  if (signing.alg !== 'HS256' && protectedHeader.kid !== signing.kid) {
    throw new Error('[tenancy] JWT firmado con un kid distinto al configurado')
  }
  const tenantId = payload.tenant_id
  if (typeof tenantId !== 'string' || tenantId.length === 0) {
    throw new Error('[tenancy] JWT sin claim tenant_id válido')
  }
  if (typeof payload.sub !== 'string' || payload.sub.length === 0) {
    throw new Error('[tenancy] JWT sin sub válido')
  }
  const role: SupabaseRole = payload.role === 'anon' ? 'anon' : 'authenticated'
  return { sub: payload.sub, role, tenant_id: tenantId }
}
