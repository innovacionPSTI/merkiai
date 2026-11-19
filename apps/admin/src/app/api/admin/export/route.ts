/**
 * GET /api/admin/export
 *
 * Genera un snapshot JSON (v3) del contenido y configuración gestionable:
 *   - store_config   (fila única, incluye favicon_url)
 *   - admin_config   (fila única — colores del panel de administración)
 *   - themes         (temas visuales del sitio web)
 *   - nav_items      (con nav_key estable)
 *   - pages          (con page_key estable)
 *   - page_sections  (con section_key estable)
 *   - section_items
 *
 * Versiones anteriores:
 *   v1 — incluía section_settings y banners (tablas eliminadas en migración 19)
 *   v2 — modelo CMS unificado sin section_settings ni banners
 *   v3 — agrega admin_config y themes
 *
 * Solo accesible por super_admin y admin.
 */
import { getAdminDb } from '@/lib/admin-db'
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { readSiteSnapshot } from '@merkiai/database'

async function requireAdmin() {
  const user = await getAdminUser()
  if (!user) return { user: null, error: NextResponse.json({ error: 'No autorizado' }, { status: 401 }) }
  if (user.role !== 'super_admin' && user.role !== 'admin') {
    return { user: null, error: NextResponse.json({ error: 'Permisos insuficientes' }, { status: 403 }) }
  }
  return { user, error: null }
}

export async function GET() {
  const { user, error } = await requireAdmin()
  if (error) return error

  const db = getAdminDb(user!.tenantId)

  const snapshot = {
    version: 3,
    exported_at: new Date().toISOString(),
    ...(await readSiteSnapshot(db)),
  }

  return new NextResponse(JSON.stringify(snapshot, null, 2), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Content-Disposition': `attachment; filename="contenido-sitio-${new Date().toISOString().slice(0, 10)}.json"`,
    },
  })
}
