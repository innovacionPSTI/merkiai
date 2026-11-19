/**
 * HU-438 · Resolver del destino de datos por tenant para el panel admin.
 *
 * Consulta al control plane (`/api/internal/tenants/{id}/db-target`) con caché
 * por instancia (TTL 60 s). Sin `CONSOLE_URL`/`INTERNAL_API_SECRET` (desarrollo
 * single-tenant) todos los tenants van al clúster compartido. Configurado, un
 * error de resolución hace fallar el request (fail-closed, nunca cae al compartido).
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
