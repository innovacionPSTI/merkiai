/**
 * E17 · HU-198 · Cuerpo de los barridos consola → panel con el contexto de cada
 * tienda dedicada FIRMADO (`signTenantContexts`, audiencia `admin`, 10 min). El
 * panel solo trabaja sobre los tenants cuya firma verifica (fail-closed).
 */
import { signTenantContexts } from '@merkiai/tenancy/tenant-context'
import { REQUEST_ID_HEADER } from '@merkiai/tenancy/request-id'
import { traceparentFromContext } from '@merkiai/database'

export const ADMIN_AUDIENCE = 'admin'

export async function internalTenantBody(dedicatedTenantIds: string[], correlationId?: string | null): Promise<string> {
  const dedicatedTenantContexts = await signTenantContexts(dedicatedTenantIds, process.env.INTERNAL_API_SECRET, ADMIN_AUDIENCE, correlationId)
  return JSON.stringify({ dedicatedTenantContexts })
}

/** Cabeceras de una llamada interna: secreto + correlación (HU-199). */
export function internalHeaders(correlationId?: string | null): Record<string, string> {
  const h: Record<string, string> = {
    'x-internal-secret': process.env.INTERNAL_API_SECRET ?? '',
    'content-type': 'application/json',
  }
  if (correlationId) h[REQUEST_ID_HEADER] = correlationId
  // HU-199 F2 · propaga la traza W3C al panel (si hay un span abierto).
  const tp = typeof traceparentFromContext === 'function' ? traceparentFromContext() : null
  if (tp) h.traceparent = tp
  return h
}
