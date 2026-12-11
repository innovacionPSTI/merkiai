/**
 * E23 · HU-341 · alcance del editor de sub-portal en el panel.
 *
 * Un usuario con rol de gestor cuyo correo está asignado a uno o más
 * sub-portales solo puede crear/editar páginas, bloques y menú de ESOS
 * sub-portales; administradores y gestores sin asignación ven todo (null).
 * En un sub-portal con publicación «con aprobación», el editor no publica:
 * envía la página a aprobación.
 */
import { NextResponse } from '@/lib/api-response'
import { subportalScopeFor, pageSubportal, getSubportal, canPublishDirectly, type Subportal } from '@merkiai/database'
import type { getAdminDb } from '@/lib/admin-db'

type Db = ReturnType<typeof getAdminDb>
type User = { email: string; role: string; tenantId: string }

export async function scopeOf(db: Db, user: User): Promise<string[] | null> {
  return subportalScopeFor(db, user.tenantId, user).catch(() => null)
}

const deny = (msg: string, code = 'subportal_scope') => NextResponse.json({ error: msg, code }, { status: 403 })

/** ¿Puede el usuario tocar una página (y opcionalmente moverla a otro sub-portal)? */
export async function guardPage(db: Db, user: User, scope: string[] | null, pageKey: string | null, nextSubportal?: string | null): Promise<NextResponse | null> {
  if (scope === null) return null
  if (pageKey) {
    const p = await pageSubportal(db, user.tenantId, pageKey)
    if (p.exists && (!p.subportalKey || !scope.includes(p.subportalKey))) return deny('Solo puedes editar las páginas de tu sub-portal.')
  }
  if (nextSubportal !== undefined && (!nextSubportal || !scope.includes(nextSubportal))) return deny('Solo puedes crear páginas en tu sub-portal.')
  return null
}

/**
 * Publicar (enabled=true o programar) en un sub-portal con aprobación: el editor
 * no publica; recibe `approval_required` y el panel envía la solicitud.
 */
export async function guardPublish(db: Db, user: User, scope: string[] | null, subportalKey: string | null): Promise<NextResponse | null> {
  if (scope === null) return null
  const sp: Subportal | null = subportalKey ? await getSubportal(db, user.tenantId, subportalKey).catch(() => null) : null
  if (canPublishDirectly(scope, sp)) return null
  return deny('Este sub-portal publica con aprobación: envía la página a aprobación del administrador.', 'approval_required')
}
