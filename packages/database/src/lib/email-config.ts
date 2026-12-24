/**
 * Resolución de la configuración de correo ACTIVA de un tenant (ADR-004 · HU-278 · ADR-013).
 *
 * Orden:
 *  1. La INSTANCIA de correo activa de la tienda (su propia cuenta: Resend, SMTP
 *     propio o de un proveedor). Es la fuente normal.
 *  2. LEGACY store_config (resend_api_key/resend_from_email).
 *  3. HU-175 · **Respaldo de la plataforma, solo para tiendas en periodo de
 *     prueba** y solo para correo transaccional: si la app registró la política
 *     (`setPlatformEmailFallbackPolicy`) y la tienda está en trial, se envía con
 *     `PLATFORM_EMAIL_API_KEY` y `PLATFORM_EMAIL_FROM` (llave solo de envío).
 *     Nunca para newsletters ni campañas (no se arriesga la reputación de la
 *     plataforma).
 *
 * El `storeName` siempre sale de store_config (no es por-instancia).
 */
import type { Db } from '../client'
import { getActiveInstance } from '../queries/integration-instances'
import { getStoreConfig } from '../queries/store-config'
import { findSuppressed, addSuppression } from '../queries/email-suppressions'
import { withSuppressionHook, type SuppressionHook } from './email-suppression'

export interface ResolvedEmailConfig {
  apiKey: string
  fromEmail: string
  storeName?: string
  provider: string
  /** Credenciales completas de la instancia (SMTP y proveedores sin API key única). */
  credentials?: Record<string, string | undefined>
  /** `tenant` = cuenta propia de la tienda · `platform` = respaldo de trial. */
  source: 'tenant' | 'platform'
}

export type EmailPurpose = 'transactional' | 'marketing'

/** Llaves por proveedor que bastan para enviar (además de `from_email`). */
const SEND_KEYS: Record<string, string[]> = { resend: ['api_key'], smtp: ['host'] }

function canSend(provider: string, creds: Record<string, string | undefined>): boolean {
  if (!creds.from_email) return false
  return (SEND_KEYS[provider] ?? ['api_key']).every((k) => !!creds[k])
}

// ── Respaldo de plataforma (trial) ───────────────────────────────────────────

/** Decide si una tienda puede usar el remitente de la plataforma (p. ej. está en trial). */
export type PlatformEmailFallbackPolicy = (tenantId: string) => Promise<boolean>
let fallbackPolicy: PlatformEmailFallbackPolicy | null = null

/** La registra cada app (web/admin) con su consulta al control plane. Sin política, no hay respaldo. */
export function setPlatformEmailFallbackPolicy(policy: PlatformEmailFallbackPolicy | null): void {
  fallbackPolicy = policy
}

/** Cuenta de correo de la PLATAFORMA (opcional, llave solo de envío). */
export function platformEmailFromEnv(env: Record<string, string | undefined>): { apiKey: string; fromEmail: string } | null {
  const apiKey = env.PLATFORM_EMAIL_API_KEY?.trim()
  const fromEmail = env.PLATFORM_EMAIL_FROM?.trim()
  return apiKey && fromEmail ? { apiKey, fromEmail } : null
}

/** HU-161 · gancho de la lista de supresión de la tienda (fail-open si la consulta falla). */
function suppressionHook(db: Db, tenantId: string): SuppressionHook {
  return {
    check: (emails) => findSuppressed(db, tenantId, emails).catch(() => new Set<string>()),
    add: (email, detail) => addSuppression(db, tenantId, { email, reason: 'bounce', source: 'smtp', detail }).then(() => undefined, () => undefined),
  }
}

export async function resolveEmailConfig(
  db: Db, tenantId: string, opts: { purpose?: EmailPurpose } = {},
): Promise<ResolvedEmailConfig | null> {
  const r = await resolveEmailConfigBase(db, tenantId, opts)
  if (!r) return null
  // HU-161 · toda ruta que copie `ec.credentials` a su EmailConfig respeta la lista de supresión.
  return { ...r, credentials: withSuppressionHook({ ...(r.credentials ?? {}) }, suppressionHook(db, tenantId)) }
}

async function resolveEmailConfigBase(
  db: Db, tenantId: string, opts: { purpose?: EmailPurpose } = {},
): Promise<ResolvedEmailConfig | null> {
  const store = await getStoreConfig(db, tenantId).catch(() => null)
  const storeName = store?.store_name ?? undefined

  const inst = await getActiveInstance(db, tenantId, 'email').catch(() => null)
  const creds = (inst?.credentials ?? {}) as Record<string, string | undefined>
  if (inst && inst.enabled && canSend(inst.provider, creds)) {
    return { apiKey: creds.api_key ?? '', fromEmail: creds.from_email!, storeName, provider: inst.provider, credentials: creds, source: 'tenant' }
  }

  // Legacy: store_config.
  if (store?.resend_api_key && store?.resend_from_email) {
    return { apiKey: store.resend_api_key, fromEmail: store.resend_from_email, storeName, provider: store.email_provider ?? 'resend', source: 'tenant' }
  }

  // Respaldo de trial (solo transaccional).
  if ((opts.purpose ?? 'transactional') !== 'transactional' || !fallbackPolicy) return null
  const platform = platformEmailFromEnv(process.env)
  if (!platform) return null
  const allowed = await fallbackPolicy(tenantId).catch(() => false)
  if (!allowed) return null
  return { apiKey: platform.apiKey, fromEmail: platform.fromEmail, storeName, provider: 'resend', source: 'platform' }
}

/**
 * Política estándar: la tienda puede usar el respaldo si el control plane la
 * reporta en `trialing`. Caché por instancia (5 min). Fail-closed: si la consola
 * no responde, NO se usa el respaldo (la tienda debe configurar su correo).
 */
export function createTrialFallbackPolicy(o: {
  baseUrl: string | null | undefined
  secret: string | null | undefined
  fetch?: typeof fetch
  ttlMs?: number
  now?: () => number
}): PlatformEmailFallbackPolicy {
  const cache = new Map<string, { value: boolean; exp: number }>()
  const ttl = o.ttlMs ?? 5 * 60_000
  const now = o.now ?? Date.now
  return async (tenantId) => {
    if (!o.baseUrl || !o.secret || !tenantId) return false
    const hit = cache.get(tenantId)
    if (hit && hit.exp > now()) return hit.value
    try {
      const res = await (o.fetch ?? fetch)(`${o.baseUrl.replace(/\/$/, '')}/api/internal/tenants/${encodeURIComponent(tenantId)}`, {
        headers: { 'x-internal-secret': o.secret }, cache: 'no-store',
      } as RequestInit)
      if (!res.ok) return false
      const d = (await res.json()) as { tenant?: { status?: string }; status?: string }
      const value = (d.tenant?.status ?? d.status) === 'trialing'
      cache.set(tenantId, { value, exp: now() + ttl })
      return value
    } catch {
      return false
    }
  }
}
