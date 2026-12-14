import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { getTenantEntitlements, resolveLimit, LIMITS } from '@/lib/entitlements'
import { listNavItemsResult, insertNavItem, patchNavItem, removeNavItem, navItemSubportal } from '@merkiai/database'
import { scopeOf } from '@/lib/subportal-scope'
import { withStorefrontPurge } from '@/lib/cdn'

/** E23 · HU-341 · ¿el ámbito (sub-portal o raíz = null) está permitido para el usuario? */
const inScope = (scope: string[] | null, key: string | null | undefined) => scope === null || (!!key && scope.includes(key))

/**
 * HU-367 AC-3 / HU-369 · niveles de navegación por plan (`max_niveles_nav`):
 * 1 = solo nivel raíz (sin subelementos). Sin límite o sin control-plane → 2
 * (el máximo que soporta el menú). Devuelve el mensaje si se excede.
 */
async function navDepthDenied(tenantId: string, parentId: unknown): Promise<string | null> {
  if (parentId === null || parentId === undefined || parentId === '') return null
  const { entitlements } = await getTenantEntitlements(tenantId).catch(() => ({ entitlements: null }))
  const max = entitlements ? resolveLimit(entitlements, LIMITS.MAX_NAV_DEPTH) : null
  return max !== null && max < 2 ? 'Tu plan permite un solo nivel de menú (sin subelementos).' : null
}

export async function GET() {
  try {
    const adminUser = await getAdminUser()
    if (!adminUser) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    const supabase = getAdminDb(adminUser.tenantId)
    const { data, error } = await listNavItemsResult(supabase)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    const scope = await scopeOf(supabase, adminUser)
    return NextResponse.json(scope ? ((data ?? []) as Array<{ subportal_key?: string | null }>).filter((n) => inScope(scope, n.subportal_key)) : data)
  } catch {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  }
}

async function handlePOST(req: NextRequest) {
  try {
    const adminUser = await getAdminUser()
    if (!adminUser) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    const body = await req.json()
    const { label, href, enabled, order_index, parent_id } = body
    const subportalKey = typeof body.subportal_key === 'string' && body.subportal_key ? body.subportal_key : null
    if (!label) return NextResponse.json({ error: 'label requerido' }, { status: 400 })
    if (!inScope(await scopeOf(getAdminDb(adminUser.tenantId), adminUser), subportalKey)) return NextResponse.json({ error: 'Solo puedes editar el menú de tu sub-portal.' }, { status: 403 })
    const depthDenied = await navDepthDenied(adminUser.tenantId, parent_id)
    if (depthDenied) return NextResponse.json({ error: depthDenied, code: 'limit', key: LIMITS.MAX_NAV_DEPTH }, { status: 403 })

    const supabase = getAdminDb(adminUser.tenantId)
    const { data, error } = await insertNavItem({
        tenant_id: adminUser.tenantId,
        label,
        href: href || null,
        enabled: enabled ?? true,
        order_index: order_index ?? 0,
        parent_id: parent_id ?? null,
        subportal_key: subportalKey,
      } as never, supabase)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json(data, { status: 201 })
  } catch {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  }
}

async function handlePATCH(req: NextRequest) {
  try {
    const adminUser = await getAdminUser()
    if (!adminUser) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    const body = await req.json()
    const { id, ...fields } = body
    if (!id) return NextResponse.json({ error: 'id requerido' }, { status: 400 })
    const depthDenied = 'parent_id' in fields ? await navDepthDenied(adminUser.tenantId, fields.parent_id) : null
    if (depthDenied) return NextResponse.json({ error: depthDenied, code: 'limit', key: LIMITS.MAX_NAV_DEPTH }, { status: 403 })

    const supabase = getAdminDb(adminUser.tenantId)
    const scope = await scopeOf(supabase, adminUser)
    if (scope && (!inScope(scope, await navItemSubportal(supabase, adminUser.tenantId, Number(id))) || ('subportal_key' in fields && !inScope(scope, fields.subportal_key)))) return NextResponse.json({ error: 'Solo puedes editar el menú de tu sub-portal.' }, { status: 403 })
    const { data, error } = await patchNavItem(id, { ...fields, updated_at: new Date().toISOString() }, supabase)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json(data)
  } catch {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  }
}

async function handleDELETE(req: NextRequest) {
  try {
    const adminUser = await getAdminUser()
    if (!adminUser) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    const { searchParams } = new URL(req.url)
    const id = searchParams.get('id')
    if (!id) return NextResponse.json({ error: 'id requerido' }, { status: 400 })

    const supabase = getAdminDb(adminUser.tenantId)
    const scope = await scopeOf(supabase, adminUser)
    if (scope && !inScope(scope, await navItemSubportal(supabase, adminUser.tenantId, Number(id)))) return NextResponse.json({ error: 'Solo puedes editar el menú de tu sub-portal.' }, { status: 403 })
    const { error } = await removeNavItem(Number(id), supabase)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  }
}

// HU-515 · al publicar cambios se invalida el caché de borde del storefront.
export const POST = withStorefrontPurge(handlePOST)
export const PATCH = withStorefrontPurge(handlePATCH)
export const DELETE = withStorefrontPurge(handleDELETE)
