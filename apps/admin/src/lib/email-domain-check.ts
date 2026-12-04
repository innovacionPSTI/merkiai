/**
 * HU-175 · ADR-013 · Comprobación del dominio remitente de una configuración de
 * correo de la tienda (su propia cuenta o servidor). Usa la API de dominios del
 * proveedor cuando existe (Resend) o el DNS público (SMTP y demás). El resultado
 * se guarda en `settings.domain_check` de la instancia (sin secretos).
 */
import {
  getDomainVerifier, senderDomain, updateInstance,
  type DomainCheck, type IntegrationInstance, type Db,
} from '@merkiai/database'

export type DomainAction = 'check' | 'verify' | 'create'

export async function runDomainCheck(db: Db, tenantId: string, inst: IntegrationInstance, action: DomainAction = 'check'): Promise<DomainCheck> {
  const creds = inst.credentials as Record<string, string | undefined>
  const domain = senderDomain(creds.from_email)
  const at = new Date().toISOString()
  let result: DomainCheck
  if (!domain) {
    result = { domain: '', method: 'dns', status: 'failed', records: [], detail: 'El correo remitente no es válido.', checkedAt: at }
  } else {
    const verifier = getDomainVerifier(inst.provider, creds)
    result = action === 'create' && verifier.create
      ? await verifier.create(domain)
      : await verifier.check(domain, { requestVerification: action === 'verify' })
  }
  await updateInstance(db, tenantId, inst.id, { settings: { domain_check: result } }).catch(() => undefined)
  return result
}
