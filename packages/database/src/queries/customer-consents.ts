/** E8/E29 · HU-527 · Historial de consentimiento de comunicación (tabla `customer_consents`, migración e17/137). */
import type { Db } from '../client'
import { currentConsents, normalizeConsentEmail, type ConsentChannel, type ConsentRecord, type ConsentSource, type ConsentState } from '../lib/consents'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any

/**
 * Registra un cambio de consentimiento. No repite el registro si el estado vigente
 * ya es el mismo. Best-effort: sin la migración 137 devuelve false sin lanzar
 * (el boletín y los avisos siguen funcionando como antes).
 */
export async function recordConsent(db: Db, tenantId: string, input: { email: string; channel: ConsentChannel; granted: boolean; source: ConsentSource }): Promise<boolean> {
  const email = normalizeConsentEmail(input.email)
  if (!email) return false
  try {
    const { data, error } = await t(db).from('customer_consents').select('granted').eq('tenant_id', tenantId).eq('email', email).eq('channel', input.channel)
      .order('created_at', { ascending: false }).limit(1)
    if (error) return false
    const last = ((data ?? []) as Array<{ granted: boolean }>)[0]
    if (last && last.granted === input.granted) return true
    const { error: e2 } = await t(db).from('customer_consents').insert({ tenant_id: tenantId, email, channel: input.channel, granted: input.granted, source: input.source })
    return !e2
  } catch { return false }
}

/** Historial completo (más reciente primero) + estado vigente. `missing` = falta la migración. */
export async function getCustomerConsents(db: Db, tenantId: string, rawEmail: string): Promise<{ history: ConsentRecord[]; current: Record<ConsentChannel, ConsentState | null>; missing: boolean }> {
  const email = normalizeConsentEmail(rawEmail)
  const empty = currentConsents([])
  if (!email) return { history: [], current: empty, missing: false }
  const { data, error } = await t(db).from('customer_consents').select('channel, granted, source, created_at').eq('tenant_id', tenantId).eq('email', email)
    .order('created_at', { ascending: false }).limit(200)
  if (error) return { history: [], current: empty, missing: /customer_consents/.test(String(error.message)) }
  const history = (data ?? []) as ConsentRecord[]
  return { history, current: currentConsents(history), missing: false }
}

/** ¿El cliente retiró explícitamente el canal? Fail-open: ante error o sin dato → false. */
export async function isConsentWithdrawn(db: Db, tenantId: string, rawEmail: string | null | undefined, channel: ConsentChannel): Promise<boolean> {
  const email = normalizeConsentEmail(rawEmail)
  if (!email) return false
  try {
    const { data, error } = await t(db).from('customer_consents').select('granted').eq('tenant_id', tenantId).eq('email', email).eq('channel', channel)
      .order('created_at', { ascending: false }).limit(1)
    if (error) return false
    const last = ((data ?? []) as Array<{ granted: boolean }>)[0]
    return last ? last.granted === false : false
  } catch { return false }
}

/** HU-151 · borra el historial del titular al eliminar su cuenta. */
export async function deleteCustomerConsents(db: Db, tenantId: string, rawEmail: string): Promise<void> {
  const email = normalizeConsentEmail(rawEmail)
  if (!email) return
  await t(db).from('customer_consents').delete().eq('tenant_id', tenantId).eq('email', email).then(() => undefined, () => undefined)
}
