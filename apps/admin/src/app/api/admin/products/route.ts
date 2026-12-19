import type { Database } from '@merkiai/database'
import { NextRequest } from 'next/server'
import { variantWeightFields } from '@merkiai/database/pos'
import { NextResponse } from '@/lib/api-response'
import { getTenantEntitlements, enforceLimit, EntitlementError, LIMITS } from '@/lib/entitlements'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { scheduleProductIndex } from '@/lib/ai-index'
import { countTenantProducts, insertProduct, insertVariants } from '@merkiai/database'
import { withStorefrontPurge } from '@/lib/cdn'

type VariantInsert = Database['public']['Tables']['product_variants']['Insert']

/** HU-510 · campos de venta por peso válidos de una variante (los inválidos los frena `weightError`). */
function weightFieldsOf(v: Record<string, unknown>) {
  const r = variantWeightFields(v)
  return 'error' in r ? {} : r
}
const weightError = (variants: unknown[]): string | null => {
  for (const v of variants ?? []) { const r = variantWeightFields((v ?? {}) as Record<string, unknown>); if ('error' in r) return r.error }
  return null
}

async function handlePOST(req: NextRequest) {
  // HU-158 Etapa 2: cliente RLS del admin acotado al tenant que administra
  // (getAdminUser().tenantId), NO service-role.
  const adminUser = await getAdminUser()
  if (!adminUser) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const tenantId = adminUser.tenantId

  const body = await req.json()
  const { name, slug, description, category_id, tax_class_id, featured, active, allow_backorder, seo_title, seo_desc, images = [], variants = [], variant_options = [] } = body

  if (!name?.trim() || !slug?.trim())
    return NextResponse.json({ error: 'Nombre y slug son requeridos' }, { status: 400 })
  const wErr = weightError(variants)
  if (wErr) return NextResponse.json({ error: wErr }, { status: 400 })
  if (variants.length === 0)
    return NextResponse.json({ error: 'El producto debe tener al menos una variante' }, { status: 400 })

  const supabase = getAdminDb(tenantId)

  // HU-173: límite de productos por plan. Regla de negocio: si el control plane
  // no está configurado (sin entitlements), no bloquea.
  const { entitlements } = await getTenantEntitlements(tenantId)
  if (entitlements) {
    const count = await countTenantProducts(supabase, tenantId)
    try {
      enforceLimit(entitlements, LIMITS.PRODUCTS, count)
    } catch (e) {
      if (e instanceof EntitlementError) {
        return NextResponse.json({ error: e.message, code: e.code, key: e.key }, { status: 403 })
      }
      throw e
    }
  }

  // Crear producto
  const { data: product, error: productError } = await insertProduct({
      name: name.trim(),
      slug: slug.trim(),
      description: description || null,
      category_id: category_id || null,
      tax_class_id: Number(tax_class_id) > 0 ? Number(tax_class_id) : null,
      featured: featured ?? false,
      active: active ?? true,
      allow_backorder: allow_backorder ?? false,
      seo_title: seo_title || null,
      seo_desc: seo_desc || null,
      images: Array.isArray(images) ? images : [],
      variant_options: Array.isArray(variant_options) && variant_options.length > 0 ? variant_options : null,
      tenant_id: tenantId,
    }, supabase)

  if (productError || !product) return NextResponse.json({ error: productError?.message ?? 'No se pudo crear el producto' }, { status: 500 })

  // Crear variantes
  const variantRows: VariantInsert[] = variants.map((v: any) => ({
    product_id: product.id,
    tenant_id: tenantId,
    weight: (v.weight || null) as VariantInsert['weight'],
    price: Number(v.price),
    compare_at_price: v.compare_at_price != null && v.compare_at_price !== '' ? Number(v.compare_at_price) : null,
    image_url: v.image_url || null,
    stock: Number(v.stock ?? 0),
    sku: v.sku || null,
    active: v.active ?? true,
    weight_kg: v.weight_kg ? Number(v.weight_kg) : null,
    length_cm: v.length_cm ? Number(v.length_cm) : null,
    width_cm:  v.width_cm  ? Number(v.width_cm)  : null,
    height_cm: v.height_cm ? Number(v.height_cm) : null,
    attributes: v.attributes && Object.keys(v.attributes).length > 0 ? v.attributes : null,
    // HU-510 · venta por peso (solo si el panel envía los campos).
    ...weightFieldsOf(v),
  }))

  const { error: variantError } = await insertVariants(variantRows, supabase)
  if (variantError) return NextResponse.json({ error: variantError.message }, { status: 500 })

  scheduleProductIndex(tenantId, [product.id])
  return NextResponse.json(product, { status: 201 })
}

// HU-515 · al publicar cambios se invalida el caché de borde del storefront.
export const POST = withStorefrontPurge(handlePOST)
