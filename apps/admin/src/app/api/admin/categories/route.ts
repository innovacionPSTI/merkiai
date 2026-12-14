import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { listAllCategories, insertCategory } from '@merkiai/database'
import { withStorefrontPurge } from '@/lib/cdn'

export async function GET() {
  const adminUser = await getAdminUser()
  if (!adminUser) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const supabase = getAdminDb(adminUser.tenantId)
  const { data, error } = await listAllCategories(supabase)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json(data)
}

async function handlePOST(req: NextRequest) {
  const adminUser = await getAdminUser()
  if (!adminUser) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })

  const body = await req.json()
  const { name, slug, description, active = true, parent_id, meta_title, meta_description } = body

  if (!name?.trim() || !slug?.trim())
    return NextResponse.json({ error: 'Nombre y slug son requeridos' }, { status: 400 })

  const supabase = getAdminDb(adminUser.tenantId)
  const { data, error } = await insertCategory({
      name: name.trim(), slug: slug.trim(), description: description ?? null, active,
      parent_id: parent_id != null && parent_id !== '' ? Number(parent_id) : null,
      meta_title: meta_title?.trim() || null,
      meta_description: meta_description?.trim() || null,
      tenant_id: adminUser.tenantId,
    }, supabase)

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json(data, { status: 201 })
}

// HU-515 · al publicar cambios se invalida el caché de borde del storefront.
export const POST = withStorefrontPurge(handlePOST)
