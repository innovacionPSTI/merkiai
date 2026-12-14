import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { logAudit, patchProducts, deleteProductsWithVariants } from '@merkiai/database'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { scheduleProductIndex } from '@/lib/ai-index'
import { userCanManageData } from '@/lib/roles'
import { withStorefrontPurge } from '@/lib/cdn'

type BatchAction = 'activate' | 'deactivate' | 'feature' | 'unfeature' | 'set_category' | 'delete'

/**
 * POST → acción masiva sobre productos (HU-131). Acotado por tenant vía RLS
 * (getAdminDb): un `.in('id', ids)` solo alcanza los productos del tenant.
 * Body: { ids: number[], action, category_id? }
 */
async function handlePOST(req: NextRequest) {
  const adminUser = await getAdminUser()
  if (!adminUser) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  if (!userCanManageData(adminUser)) return NextResponse.json({ error: 'Permisos insuficientes para acciones masivas' }, { status: 403 })

  const body = await req.json().catch(() => ({}))
  const ids: number[] = Array.isArray(body?.ids) ? body.ids.filter((n: unknown) => Number.isInteger(n)) : []
  const action: BatchAction = body?.action
  if (ids.length === 0) return NextResponse.json({ error: 'Sin productos seleccionados' }, { status: 400 })

  const supabase = getAdminDb(adminUser.tenantId)

  let error: { message: string } | null = null

  switch (action) {
    case 'activate':
      ({ error } = await patchProducts(ids, { active: true }, supabase)); break
    case 'deactivate':
      ({ error } = await patchProducts(ids, { active: false }, supabase)); break
    case 'feature':
      ({ error } = await patchProducts(ids, { featured: true }, supabase)); break
    case 'unfeature':
      ({ error } = await patchProducts(ids, { featured: false }, supabase)); break
    case 'set_category': {
      const category_id = body?.category_id === null || body?.category_id === ''
        ? null
        : Number(body?.category_id)
      if (category_id !== null && !Number.isInteger(category_id))
        return NextResponse.json({ error: 'Categoría inválida' }, { status: 400 })
      ;({ error } = await patchProducts(ids, { category_id }, supabase))
      break
    }
    case 'delete':
      // Las variantes se eliminan primero (FK). RLS confina al tenant.
      ;({ error } = await deleteProductsWithVariants(ids, supabase)); break
    default:
      return NextResponse.json({ error: 'Acción no reconocida' }, { status: 400 })
  }

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  await logAudit(supabase, {
    tenantId: adminUser.tenantId, actorEmail: adminUser.email, actorRole: adminUser.role,
    action: 'products.batch', entity: 'products',
    summary: `Acción masiva "${action}" sobre ${ids.length} producto(s)`,
    metadata: { action, count: ids.length, ids },
  })

  // HU-137 · el índice semántico sigue al catálogo (activos entran, inactivos salen).
  scheduleProductIndex(adminUser.tenantId, ids)
  return NextResponse.json({ ok: true, affected: ids.length, action })
}

// HU-515 · al publicar cambios se invalida el caché de borde del storefront.
export const POST = withStorefrontPurge(handlePOST)
