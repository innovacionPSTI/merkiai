/**
 * URL base del storefront por tenant (E17 · HU-157).
 *
 * En multi-tenant la URL ya no es una constante de entorno: cada tenant vive en
 * su subdominio por defecto o en su dominio propio. Estos helpers derivan la base
 * correcta para construir URLs externas (webhook/return de pagos, canónicas SEO,
 * links de email, previews).
 *
 * Orden de precedencia (seguro):
 *   1. Dominio canónico del tenant (`tenants.primary_domain` || `subdomain`) —
 *      lo pasará HU-157/174 cuando la resolución por host esté cableada.
 *   2. Host de la petición (multi-tenant por subdominio) — este incremento.
 *   3. `NEXT_PUBLIC_SITE_URL` — fallback single-tenant/dev.
 */

import { trustedOrigin } from '@merkiai/tenancy/trusted-host'

function stripTrailingSlash(u: string): string {
  return u.replace(/\/$/, '')
}

/**
 * Deriva `https://${host}` desde la petición. HU-520: SOLO `Host` (la misma
 * cabecera con la que el CDN arma la llave de caché y con la que Vercel/Cloudflare
 * enrutan: un host que no sea un dominio configurado nunca llega a la app);
 * `X-Forwarded-Host` / `X-Forwarded-Proto` se ignoran y el protocolo es https
 * salvo en desarrollo local.
 */
export function baseUrlFromRequest(req: { headers: Headers }): string {
  const origin = trustedOrigin((n) => req.headers.get(n))
  return stripTrailingSlash(origin || (process.env.NEXT_PUBLIC_SITE_URL ?? ''))
}

/**
 * URL canónica de un tenant a partir de su registro. Fuente de verdad para
 * URLs estables (webhook, SEO, email). Cuando exista `primary_domain` (dominio
 * propio verificado, HU-174) se usa; si no, el subdominio por defecto.
 */
export function tenantBaseUrl(
  tenant: { primaryDomain?: string | null; subdomain?: string | null } | null | undefined,
  rootDomain: string = process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? 'merkiai.com',
): string | null {
  if (tenant?.primaryDomain) return stripTrailingSlash(`https://${tenant.primaryDomain}`)
  if (tenant?.subdomain) return stripTrailingSlash(`https://${tenant.subdomain}.${rootDomain}`)
  return null
}

/**
 * Base URL preferida: dominio canónico del tenant si se conoce; si no, el host
 * de la petición; y por último el env de fallback.
 */
export function resolveBaseUrl(
  req: { headers: Headers },
  tenant?: { primaryDomain?: string | null; subdomain?: string | null } | null,
): string {
  return tenantBaseUrl(tenant) ?? baseUrlFromRequest(req)
}

/**
 * HU-520 · URL para enlaces que SALEN de la petición (correos, retorno de pago,
 * certificados): el dominio CANÓNICO de la tienda (dominio propio verificado o
 * subdominio) resuelto contra el registro de tiendas por el `Host`. Si no se puede
 * resolver (desarrollo, pruebas), cae al origen confiable de la petición.
 */
export async function canonicalSiteUrl(req: { headers: Headers }): Promise<string> {
  try {
    const mod = await import('./tenant-context')
    const t = typeof mod.tryResolveTenantByHost === 'function' ? await mod.tryResolveTenantByHost() : null
    return resolveBaseUrl(req, t)
  } catch {
    return baseUrlFromRequest(req)
  }
}
