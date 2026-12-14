import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { listThemes, insertTheme } from '@merkiai/database'
import { withStorefrontPurge } from '@/lib/cdn'

async function requireAdmin() {
  const user = await getAdminUser()
  if (!user) return { user: null, error: NextResponse.json({ error: 'No autorizado' }, { status: 401 }) }
  if (user.role !== 'super_admin' && user.role !== 'admin' && user.role !== 'gestor_tienda') {
    return { user: null, error: NextResponse.json({ error: 'Permisos insuficientes' }, { status: 403 }) }
  }
  return { user, error: null }
}

/** GET /api/admin/themes — lista todos los temas */
export async function GET() {
  const { user, error } = await requireAdmin()
  if (error) return error

  const supabase = getAdminDb(user!.tenantId)
  const { data, error: dbError } = await listThemes(supabase)

  if (dbError) return NextResponse.json({ error: dbError.message }, { status: 500 })
  return NextResponse.json({ themes: data ?? [] })
}

/** POST /api/admin/themes — crea un nuevo tema */
async function handlePOST(req: NextRequest) {
  const { user, error } = await requireAdmin()
  if (error) return error

  const body = await req.json()
  const {
    name,
    color_primary, color_dark, color_cream, color_cream_warm,
    color_yellow, color_yellow_pale, color_text, color_price,
    font_display, font_body,
    color_scheme, dark_bg, dark_surface, dark_text,
    template,
  } = body

  if (!name) return NextResponse.json({ error: 'El nombre es requerido' }, { status: 400 })

  const scheme = ['light', 'auto', 'dark'].includes(color_scheme) ? color_scheme : 'light'

  const supabase = getAdminDb(user!.tenantId)
  const { data, error: dbError } = await insertTheme({
      name,
      tenant_id: user!.tenantId,
      is_active: false,
      color_primary:     color_primary     ?? '#614A2A',
      color_dark:        color_dark        ?? '#604B30',
      color_cream:       color_cream       ?? '#FFF0D1',
      color_cream_warm:  color_cream_warm  ?? '#FFF1D3',
      color_yellow:      color_yellow      ?? '#FFF6B8',
      color_yellow_pale: color_yellow_pale ?? '#FDF8B9',
      color_text:        color_text        ?? '#2D1A0A',
      color_price:       color_price       ?? null,
      font_display:      font_display      ?? 'cormorant',
      font_body:         font_body         ?? 'dm-sans',
      // HU-121 · layout de la plantilla
      template:          (typeof template === 'string' && template.trim()) ? template.trim() : null,
      // HU-247 · modo claro/oscuro
      color_scheme:      scheme,
      dark_bg:           scheme === 'light' ? null : (dark_bg      ?? null),
      dark_surface:      scheme === 'light' ? null : (dark_surface ?? null),
      dark_text:         scheme === 'light' ? null : (dark_text    ?? null),
    }, supabase)

  if (dbError) return NextResponse.json({ error: dbError.message }, { status: 500 })
  return NextResponse.json({ theme: data }, { status: 201 })
}

// HU-515 · al publicar cambios se invalida el caché de borde del storefront.
export const POST = withStorefrontPurge(handlePOST)
