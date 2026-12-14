import { parseCategoriesCsv, CATEGORY_IMPORT_TEMPLATE, listCategorySlugs, insertCategory, patchCategory } from '@merkiai/database'
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { logAudit } from '@merkiai/database'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { userCanManageData } from '@/lib/roles'
import { withStorefrontPurge } from '@/lib/cdn'

/** GET → plantilla CSV de categorías. */
export async function GET() {
  const adminUser = await getAdminUser()
  if (!adminUser) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  return new NextResponse(CATEGORY_IMPORT_TEMPLATE, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="plantilla-categorias.csv"',
    },
  })
}

/**
 * POST → importa categorías por CSV (HU-132). Reusa el motor de parseo; la
 * jerarquía (`parent_slug`) se resuelve a `parent_id` en una segunda pasada
 * (contra las categorías del archivo + las ya existentes). Acotado por tenant
 * vía RLS. Body: { csv, mode?: 'create'|'upsert', preview?: boolean }.
 */
async function handlePOST(req: NextRequest) {
  const adminUser = await getAdminUser()
  if (!adminUser) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  if (!userCanManageData(adminUser)) return NextResponse.json({ error: 'Permisos insuficientes para importar datos' }, { status: 403 })
  const tenantId = adminUser.tenantId

  const body = await req.json().catch(() => ({}))
  const csv: string = typeof body?.csv === 'string' ? body.csv : ''
  const previewOnly = body?.preview === true
  const mode: 'create' | 'upsert' = body?.mode === 'upsert' ? 'upsert' : 'create'
  if (!csv.trim()) return NextResponse.json({ error: 'CSV vacío' }, { status: 400 })

  const { categories, errors: parseErrors } = parseCategoriesCsv(csv)
  const supabase = getAdminDb(tenantId)

  const existing = await listCategorySlugs(supabase)
  const idBySlug = new Map<string, number>((existing ?? []).map((c: any) => [c.slug, c.id]))

  const skipped: { slug: string; reason: string }[] = []
  const toCreate: typeof categories = []
  const toUpdate: typeof categories = []
  for (const c of categories) {
    if (idBySlug.has(c.slug)) {
      if (mode === 'upsert') toUpdate.push(c)
      else skipped.push({ slug: c.slug, reason: 'Ya existe una categoría con ese slug' })
    } else toCreate.push(c)
  }

  const summary = {
    mode,
    parsed: categories.length,
    toCreate: toCreate.length,
    toUpdate: toUpdate.length,
    skipped,
    parseErrors,
    created: 0,
    updated: 0,
    errors: [] as { slug: string; message: string }[],
  }

  if (previewOnly) return NextResponse.json({ preview: true, ...summary })

  const fields = (c: typeof categories[number]) => ({
    name: c.name,
    description: c.description,
    meta_title: c.meta_title,
    meta_description: c.meta_description,
    image_url: c.image_url,
    active: c.active,
    ...(c.order_index != null ? { order_index: c.order_index } : {}),
  })

  // 1ª pasada: crear/actualizar (sin parent todavía).
  for (const c of toCreate) {
    const { data, error } = await insertCategory({ slug: c.slug, ...fields(c), tenant_id: tenantId }, supabase, 'id')
    if (error || !data) { summary.errors.push({ slug: c.slug, message: error?.message ?? 'Error al crear' }); continue }
    idBySlug.set(c.slug, data.id)
    summary.created++
  }
  for (const c of toUpdate) {
    const id = idBySlug.get(c.slug)!
    const { error } = await patchCategory(id, fields(c), supabase)
    if (error) { summary.errors.push({ slug: c.slug, message: error.message }); continue }
    summary.updated++
  }

  // 2ª pasada: resuelve la jerarquía (parent_slug → parent_id).
  for (const c of [...toCreate, ...toUpdate]) {
    const id = idBySlug.get(c.slug)
    if (!id) continue
    const parentId = c.parent_slug ? idBySlug.get(c.parent_slug) : null
    if (c.parent_slug && !parentId) {
      summary.errors.push({ slug: c.slug, message: `Categoría madre "${c.parent_slug}" no encontrada` })
      continue
    }
    if (parentId === id) continue // nunca autoreferencia
    await patchCategory(id, { parent_id: parentId ?? null }, supabase)
  }

  await logAudit(supabase, {
    tenantId, actorEmail: adminUser.email, actorRole: adminUser.role,
    action: 'data.import', entity: 'categories', summary: 'Importó categorías (CSV)', metadata: { ...summary },
  })
  return NextResponse.json(summary, { status: 201 })
}

// HU-515 · al publicar cambios se invalida el caché de borde del storefront.
export const POST = withStorefrontPurge(handlePOST)
