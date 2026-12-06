import { getVariantTypes, getProductName, getProductForEdit, listCategoryOptions, listTaxClasses } from '@merkiai/database'
import { notFound, redirect } from 'next/navigation'
import type { Metadata } from 'next'
import ProductForm from '../ProductForm'
import { aiAvailableForTenant } from '@/lib/ai-context'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'

export const dynamic = 'force-dynamic'

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params
  const adminUser = await getAdminUser()
  if (!adminUser) return { title: 'Producto' }
  const supabase = getAdminDb(adminUser.tenantId)
  const name = await getProductName(Number(id), supabase)
  return { title: name ? `Editar: ${name}` : 'Producto' }
}

export default async function EditarProductoPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  // HU-158 Etapa 2/3: cliente RLS del tenant (antes: service-role sin filtro).
  const adminUser = await getAdminUser()
  if (!adminUser) redirect('/no-autorizado')
  const supabase = getAdminDb(adminUser.tenantId)

  const [product, categories, variantTypes] = await Promise.all([
    getProductForEdit(Number(id), supabase),
    listCategoryOptions(supabase, { activeOnly: true }),
    getVariantTypes(true, supabase),
  ])

  if (!product) notFound()

  return (
    <div>
      <ProductForm product={product} categories={categories ?? []} variantTypes={variantTypes} aiEnabled={await aiAvailableForTenant(adminUser.tenantId)} taxClasses={await listTaxClasses(getAdminDb(adminUser.tenantId), adminUser.tenantId).catch(() => [])} />
    </div>
  )
}
