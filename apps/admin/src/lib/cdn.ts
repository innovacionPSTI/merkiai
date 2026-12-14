/**
 * HU-515 · Invalida el caché de borde (Cloudflare) del storefront de un comercio
 * cuando el panel publica cambios (contenido, productos, menú, tema, configuración).
 * No-op si no hay Cloudflare configurado. Nunca bloquea ni hace fallar la acción:
 * se ejecuta después de responder (`after`) y con un mínimo de 10 s entre purgas
 * del mismo comercio para no saturar la API en ediciones seguidas.
 */
import { after } from 'next/server'
import { cdnConfigFromEnv, purgeCdnHosts, storefrontHosts } from '@merkiai/database'
import { consoleUrl } from './console-url'
import { getAdminUser } from './auth'

const BASE_DOMAIN = process.env.STOREFRONT_BASE_DOMAIN ?? 'merkiai.com'
const last = new Map<string, number>()
/** Solo comprueba el entorno (sin tocar la capa de datos): barato y seguro en pruebas. */
const cdnEnabled = () => !!process.env.CLOUDFLARE_CDN_ZONE_ID?.trim() && !!process.env.CLOUDFLARE_CDN_API_TOKEN?.trim()

async function tenantHosts(tenantId: string): Promise<string[]> {
  const base = consoleUrl()
  const secret = process.env.INTERNAL_API_SECRET
  if (!base || !secret) return []
  const res = await fetch(`${base.replace(/\/$/, '')}/api/internal/tenants/${tenantId}`, { headers: { 'x-internal-secret': secret }, cache: 'no-store' })
  if (!res.ok) return []
  const t = (await res.json())?.tenant as { subdomain?: string | null; primary_domain?: string | null } | undefined
  return t ? storefrontHosts({ subdomain: t.subdomain, primaryDomain: t.primary_domain }, BASE_DOMAIN) : []
}

export async function purgeStorefront(tenantId: string, now = Date.now()): Promise<void> {
  const cfg = cdnConfigFromEnv(process.env)
  if (!cfg) return
  if (now - (last.get(tenantId) ?? 0) < 10_000) return
  last.set(tenantId, now)
  try {
    const r = await purgeCdnHosts(await tenantHosts(tenantId), cfg)
    if (!r.ok && !r.skipped) console.warn('[cdn] purga fallida', { tenantId, error: r.error })
  } catch (e) {
    console.warn('[cdn] purga fallida', { tenantId, error: e instanceof Error ? e.message : String(e) })
  }
}

/** Envuelve un handler de la API del panel: si responde 2xx, purga el storefront del comercio. */
export function withStorefrontPurge<A extends unknown[], R extends Response>(handler: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
  return async (...args: A) => {
    const res = await handler(...args)
    if (res.ok && cdnEnabled()) {
      const job = async () => { const u = await getAdminUser().catch(() => null); if (u?.tenantId) await purgeStorefront(u.tenantId) }
      try { after(job) } catch { void job() }
    }
    return res
  }
}
