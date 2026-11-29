/**
 * HU-438 · Resolver del destino de datos por tenant para el storefront cuando
 * se conoce el tenant pero no el host (webhooks, reconcile, crons).
 *
 * Consulta al control plane (`/api/internal/tenants/{id}/db-target`) con caché
 * por instancia (TTL 60 s). Sin `CONSOLE_URL`/`INTERNAL_API_SECRET` (desarrollo
 * single-tenant) → compartido. Configurado, un error hace fallar el request
 * (fail-closed, nunca cae al compartido).
 */
import { createControlPlaneTargetResolver, type TargetResolver } from '@merkiai/tenancy'
import { consoleUrl } from './console-url'

let resolver: TargetResolver | null = null

export function getDbTargetResolver(): TargetResolver {
  if (!resolver) {
    resolver = createControlPlaneTargetResolver({
      baseUrl: consoleUrl(),
      secret: process.env.INTERNAL_API_SECRET,
    })
  }
  return resolver
}

/** Destino compartido (globals de env). */
export function sharedTarget(jwtSecret: string | undefined) {
  return {
    url: process.env.NEXT_PUBLIC_SUPABASE_URL!,
    anonKey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    jwtSecret,
  }
}
