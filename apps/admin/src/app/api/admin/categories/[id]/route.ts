import type { Database } from '@merkiai/database'
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { updateCategory, countProductsInCategory, deleteCategory } from '@merkiai/database'
import { withStorefrontPurge } from '@/lib/cdn'

type CategoryUpdate = Database['public']['Tables']['categories']['Update']

async function handlePATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const adminUser = await getAdminUser()
  if (!adminUser) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const { tenant_id: _t, ...body } = (await req.json()) as CategoryUpdate & { tenant_id?: string }
  const supabase = getAdminDb(adminUser.tenantId)

  const { data, error } = await updateCategory(Number(id), body, supabase)

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json(data)
}

async function handleDELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const adminUser = await getAdminUser()
  if (!adminUser) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const supabase = getAdminDb(adminUser.tenantId)

  // Verificar que no haya productos asociados
  const count = await countProductsInCategory(Number(id), supabase)

  if (count && count > 0)
    return NextResponse.json(
      { error: `No se puede eliminar: hay ${count} producto(s) en esta categoría` },
      { status: 400 }
    )

  const { error } = await deleteCategory(Number(id), supabase)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}

// HU-515 · al publicar cambios se invalida el caché de borde del storefront.
export const PATCH = withStorefrontPurge(handlePATCH)
export const DELETE = withStorefrontPurge(handleDELETE)
