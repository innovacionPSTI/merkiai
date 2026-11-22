/**
 * HU-170b · Reporte de errores en los bordes sensibles del panel.
 * Etiqueta cada evento con `tenant_id` (filtrar por tienda en el mismo proyecto
 * Sentry) y el rol del actor; el `ErrorReporter` compartido hace el scrubbing de
 * PII/secretos del `extra`. Sin DSN solo queda el log. Nunca lanza.
 */
import { reportError } from '@merkiai/database'

export function reportAdminError(
  err: unknown,
  scope: string,
  actor?: { tenantId?: string | null; role?: string | null } | null,
  extra?: Record<string, unknown>,
): void {
  try {
    reportError(err, {
      scope: `admin.${scope}`,
      tenantId: actor?.tenantId ?? undefined,
      extra: { ...(actor?.role ? { actor_role: actor.role } : {}), ...(extra ?? {}) },
    })
  } catch { /* reportar nunca debe tumbar la respuesta */ }
}
