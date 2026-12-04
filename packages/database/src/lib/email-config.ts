/**
 * Resolución de la configuración de correo ACTIVA de un tenant (ADR-004 · HU-278).
 *
 * Fuente de verdad: la INSTANCIA de correo activa (integration_instances). Si no
 * hay, cae al LEGACY store_config (resend_api_key/resend_from_email). El
 * `storeName` siempre sale de store_config (no es por-instancia).
 */
import type { Db } from '../client'
import { getActiveInstance } from '../queries/integration-instances'
import { getStoreConfig } from '../queries/store-config'
import { getSendingDomain } from '../queries/email-sending-domains'

export interface ResolvedEmailConfig {
  apiKey: string
  fromEmail: string
  storeName?: string
  provider: string
  /**
   * HU-175 · De dónde sale el remitente: cuenta propia de la tienda (`tenant`),
   * dominio propio verificado en la cuenta de la plataforma (`managed_domain`) o
   * remitente de la plataforma (`platform`).
   */
  source?: 'tenant' | 'managed_domain' | 'platform'
}

/** HU-175 · Cuenta de correo de la PLATAFORMA (opcional). Sin ella, nada cambia. */
export function platformEmailFromEnv(env: Record<string, string | undefined>): { apiKey: string; fromEmail: string } | null {
  const apiKey = env.PLATFORM_EMAIL_API_KEY?.trim()
  const fromEmail = env.PLATFORM_EMAIL_FROM?.trim()
  return apiKey && fromEmail ? { apiKey, fromEmail } : null
}

export async function resolveEmailConfig(db: Db, tenantId: string): Promise<ResolvedEmailConfig | null> {
  const store = await getStoreConfig(db, tenantId).catch(() => null)
  const storeName = store?.store_name ?? undefined

  const inst = await getActiveInstance(db, tenantId, 'email').catch(() => null)
  const creds = (inst?.credentials ?? {}) as Record<string, string | undefined>
  if (inst && inst.enabled && creds.api_key && creds.from_email) {
    return { apiKey: creds.api_key, fromEmail: creds.from_email, storeName, provider: inst.provider, source: 'tenant' }
  }

  // Legacy: store_config.
  if (store?.resend_api_key && store?.resend_from_email) {
    return { apiKey: store.resend_api_key, fromEmail: store.resend_from_email, storeName, provider: store.email_provider ?? 'resend', source: 'tenant' }
  }

  // HU-175 · cuenta de la plataforma: dominio propio verificado (AC-4) o, si no
  // está verificado o falla la lectura, el remitente de la plataforma.
  const platform = platformEmailFromEnv(process.env)
  if (!platform) return null
  const managed = await getSendingDomain(db, tenantId).catch(() => null)
  if (managed && managed.status === 'verified') {
    return { apiKey: platform.apiKey, fromEmail: managed.fromEmail, storeName, provider: 'resend', source: 'managed_domain' }
  }
  return { apiKey: platform.apiKey, fromEmail: platform.fromEmail, storeName, provider: 'resend', source: 'platform' }
}
