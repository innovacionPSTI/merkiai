import type { MetadataRoute } from 'next'
import { headers } from 'next/headers'
import { trustedOrigin } from '@merkiai/tenancy/trusted-host'

// HU-174 v2: el sitemap referenciado usa el HOST del tenant (dominio propio o
// subdominio), no un NEXT_PUBLIC_SITE_URL fijo. Fallback al env en dev.
export default async function robots(): Promise<MetadataRoute.Robots> {
  const h = await headers()
  // HU-520 · solo `Host` (la llave de la caché) y siempre https.
  const origin = trustedOrigin((n) => h.get(n))
  const base = origin || (process.env.NEXT_PUBLIC_SITE_URL ?? '').replace(/\/$/, '')

  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: ['/api/', '/account/', '/checkout/', '/handler/'],
      },
    ],
    sitemap: `${base}/sitemap.xml`,
  }
}
