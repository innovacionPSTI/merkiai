/**
 * HU-515 · Invalidación del caché de borde (Cloudflare) por comercio.
 * Al publicar contenido en el panel se purga lo cacheado de los hosts del comercio
 * (subdominio de plataforma + dominio propio + www). Usa la API «purge by hostname»
 * (`POST /zones/{zone}/purge_cache { hosts }`), que en la zona SaaS cubre también
 * los custom hostnames. Sin `CLOUDFLARE_CDN_ZONE_ID`/`CLOUDFLARE_CDN_API_TOKEN` es
 * un no-op (desarrollo, pruebas o Vercel sin Cloudflare delante).
 */

export interface CdnConfig { zoneId: string; token: string; apiBase?: string }

export function cdnConfigFromEnv(env: Record<string, string | undefined>): CdnConfig | null {
  const zoneId = env.CLOUDFLARE_CDN_ZONE_ID?.trim()
  const token = env.CLOUDFLARE_CDN_API_TOKEN?.trim()
  return zoneId && token && /^[a-f0-9]{32}$/i.test(zoneId) ? { zoneId, token } : null
}

const HOST = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/

/** Hosts del comercio a purgar (únicos y válidos; incluye `www.` del dominio propio). PURA. */
export function storefrontHosts(t: { subdomain?: string | null; primaryDomain?: string | null }, baseDomain: string): string[] {
  const out = new Set<string>()
  const add = (h: string | null | undefined) => { const x = (h ?? '').trim().toLowerCase().replace(/\.$/, ''); if (HOST.test(x)) out.add(x) }
  if (t.subdomain) add(`${t.subdomain}.${baseDomain}`)
  if (t.primaryDomain) {
    const d = t.primaryDomain.toLowerCase().replace(/^www\./, '')
    add(d); add(`www.${d}`)
  }
  return [...out]
}

/** Peticiones de purga (máx. 30 hosts por llamada). PURA. */
export function purgeRequests(cfg: CdnConfig, hosts: string[]): Array<{ url: string; body: { hosts: string[] } }> {
  const url = `${cfg.apiBase ?? 'https://api.cloudflare.com/client/v4'}/zones/${cfg.zoneId}/purge_cache`
  const out: Array<{ url: string; body: { hosts: string[] } }> = []
  for (let i = 0; i < hosts.length; i += 30) out.push({ url, body: { hosts: hosts.slice(i, i + 30) } })
  return out
}

export type PurgeResult = { ok: true; purged: number } | { ok: false; skipped?: boolean; error?: string }

export async function purgeCdnHosts(hosts: string[], cfg: CdnConfig | null, fetchImpl: typeof fetch = fetch): Promise<PurgeResult> {
  if (!cfg) return { ok: false, skipped: true }
  if (!hosts.length) return { ok: true, purged: 0 }
  let purged = 0
  for (const r of purgeRequests(cfg, hosts)) {
    const res = await fetchImpl(r.url, { method: 'POST', headers: { authorization: `Bearer ${cfg.token}`, 'content-type': 'application/json' }, body: JSON.stringify(r.body) })
    const d = await res.json().catch(() => null) as { success?: boolean; errors?: Array<{ message?: string }> } | null
    if (!res.ok || d?.success === false) return { ok: false, error: d?.errors?.[0]?.message ?? `HTTP ${res.status}` }
    purged += r.body.hosts.length
  }
  return { ok: true, purged }
}
