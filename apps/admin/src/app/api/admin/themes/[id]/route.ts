import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { activateTheme, patchTheme, getTheme, removeTheme } from '@merkiai/database'
import { withStorefrontPurge } from '@/lib/cdn'

async function requireAdmin() {
  const user = await getAdminUser()
  if (!user) return { user: null, error: NextResponse.json({ error: 'No autorizado' }, { status: 401 }) }
  if (user.role !== 'super_admin' && user.role !== 'admin' && user.role !== 'gestor_tienda') {
    return { user: null, error: NextResponse.json({ error: 'Permisos insuficientes' }, { status: 403 }) }
  }
  return { user, error: null }
}

type Params = { params: Promise<{ id: string }> }

/**
 * PATCH /api/admin/themes/[id]
 * Acepta campos de color/fuente para actualizar, y/o:
 *   { setActive: true } → activa este tema (desactiva todos los demás)
 */
async function handlePATCH(req: NextRequest, { params }: Params) {
  const { user, error } = await requireAdmin()
  if (error) return error

  const { id } = await params
  const themeId = parseInt(id, 10)
  if (isNaN(themeId)) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })

  const body = await req.json()
  const supabase = getAdminDb(user!.tenantId)

  // Activar tema: desactivar todos primero, luego activar éste
  if (body.setActive === true) {
    const { error: activateErr } = await activateTheme(themeId, supabase)
    if (activateErr) return NextResponse.json({ error: activateErr.message }, { status: 500 })
    return NextResponse.json({ ok: true })
  }

  // Actualización de campos
  const allowed = [
    'name',
    'color_primary', 'color_dark', 'color_cream', 'color_cream_warm',
    'color_yellow', 'color_yellow_pale', 'color_text', 'color_price',
    'font_display', 'font_body',
    // HU-247 · modo claro/oscuro · HU-121 · layout de la plantilla
    'color_scheme', 'dark_bg', 'dark_surface', 'dark_text', 'template',
  ]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const updates: any = {}
  for (const key of allowed) {
    if (key in body) updates[key] = body[key]
  }
  // Si se vuelve a modo claro, limpia la paleta oscura para no dejar residuos.
  if (updates.color_scheme === 'light') {
    updates.dark_bg = null
    updates.dark_surface = null
    updates.dark_text = null
  }

  if (!Object.keys(updates).length) {
    return NextResponse.json({ error: 'Sin campos para actualizar' }, { status: 400 })
  }

  const { data, error: dbError } = await patchTheme(themeId, updates, supabase)

  if (dbError) return NextResponse.json({ error: dbError.message }, { status: 500 })
  return NextResponse.json({ theme: data })
}

/** DELETE /api/admin/themes/[id] — elimina un tema no activo y no por defecto */
async function handleDELETE(_req: NextRequest, { params }: Params) {
  const { user, error } = await requireAdmin()
  if (error) return error

  const { id } = await params
  const themeId = parseInt(id, 10)
  if (isNaN(themeId)) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })

  const supabase = getAdminDb(user!.tenantId)

  const { data: theme } = await getTheme(themeId, supabase)

  if (!theme) return NextResponse.json({ error: 'Tema no encontrado' }, { status: 404 })
  if (theme.is_active) return NextResponse.json({ error: 'No se puede eliminar el tema activo' }, { status: 400 })
  if (theme.is_default) return NextResponse.json({ error: 'No se puede eliminar el tema por defecto' }, { status: 400 })

  const { error: dbError } = await removeTheme(themeId, supabase)
  if (dbError) return NextResponse.json({ error: dbError.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}

// HU-515 · al publicar cambios se invalida el caché de borde del storefront.
export const PATCH = withStorefrontPurge(handlePATCH)
export const DELETE = withStorefrontPurge(handleDELETE)
