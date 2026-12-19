import type { Database } from '@merkiai/database'
import { NextRequest } from 'next/server'
import { variantWeightFields } from '@merkiai/database/pos'
import { NextResponse } from '@/lib/api-response'
import { resolveEmailConfig, getStoreDefaultLocale, notifyBackInStock, suggestRedirectOnSlugChange, getProductWithRelations, getProductSlug, updateProduct, deleteVariant, getVariantStockMap, upsertVariants, deleteProductWithVariants } from '@merkiai/database'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { scheduleProductIndex } from '@/lib/ai-index'
import { withStorefrontPurge } from '@/lib/cdn'

type ProductUpdate = Database['public']['Tables']['products']['Update']
type VariantUpsert = Database['public']['Tables']['product_variants']['Insert']

/** HU-510 · campos de venta por peso válidos de una variante (los inválidos los frena `weightError`). */
function weightFieldsOf(v: Record<string, unknown>) {
  const r = variantWeightFields(v)
  return 'error' in r ? {} : r
}
const weightError = (variants: unknown[]): string | null => {
  for (const v of variants ?? []) { const r = variantWeightFields((v ?? {}) as Record<string, unknown>); if ('error' in r) return r.error }
  return null
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const adminUser = await getAdminUser()
  if (!adminUser) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const supabase = getAdminDb(adminUser.tenantId)
  const { data, error } = await getProductWithRelations(Number(id), supabase)
  if (error) return NextResponse.json({ error: error.message }, { status: 404 })
  return NextResponse.json(data)
}

async function handlePATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const adminUser = await getAdminUser()
  if (!adminUser) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const body = await req.json()
  const { variants } = body
  const wErr = Array.isArray(variants) ? weightError(variants) : null
  if (wErr) return NextResponse.json({ error: wErr }, { status: 400 })

  // Whitelist de columnas del producto: nunca se hace spread del body porque el
  // form del admin incluye campos solo-UI (selectedTypeIds, category, created_at,
  // min_price/max_price, …) que no son columnas y hacen fallar el update
  // ("Could not find the 'X' column of 'products'"). tenant_id tampoco se acepta
  // del cliente (RLS lo protege). Se omite cada campo que no venga en el body.
  const productData: ProductUpdate = {}
  if ('name' in body)            productData.name = String(body.name ?? '').trim()
  if ('slug' in body)            productData.slug = String(body.slug ?? '').trim()
  if ('description' in body)     productData.description = body.description || null
  if ('category_id' in body)     productData.category_id = body.category_id ? Number(body.category_id) : null
  if ('tax_class_id' in body)    productData.tax_class_id = Number(body.tax_class_id) > 0 ? Number(body.tax_class_id) : null
  if ('featured' in body)        productData.featured = !!body.featured
  if ('active' in body)          productData.active = !!body.active
  if ('allow_backorder' in body) productData.allow_backorder = !!body.allow_backorder
  if ('seo_title' in body)       productData.seo_title = body.seo_title || null
  if ('seo_desc' in body)        productData.seo_desc = body.seo_desc || null
  if ('images' in body)          productData.images = Array.isArray(body.images) ? body.images : []
  if ('variant_options' in body) productData.variant_options = Array.isArray(body.variant_options) && body.variant_options.length > 0 ? body.variant_options : null

  const supabase = getAdminDb(adminUser.tenantId)

  // HU-113 (AC-3): si cambia el slug, se auto-sugiere un redirect 301 de la URL
  // vieja a la nueva. Se lee el slug previo antes del update.
  let prevSlug: string | null = null
  if ('slug' in body) {
    prevSlug = await getProductSlug(Number(id), supabase)
  }

  // Actualizar datos del producto
  const { data: product, error: productError } = await updateProduct(Number(id), productData, supabase)
  if (productError || !product) return NextResponse.json({ error: productError?.message ?? 'No se pudo actualizar el producto' }, { status: 500 })

  // HU-113: alta best-effort del redirect tras confirmar el cambio de slug.
  if (prevSlug && product?.slug && prevSlug !== product.slug) {
    await suggestRedirectOnSlugChange(`/shop/${prevSlug}`, `/shop/${product.slug}`, supabase, adminUser.tenantId)
  }

  // Sincronizar variantes si se enviaron
  if (variants) {
    // Eliminar las que tienen _delete: true
    const toDelete = variants.filter((v: any) => v._delete && v.id)
    for (const v of toDelete) {
      await deleteVariant(Number(v.id), supabase)
    }

    // HU-105: stock ANTES del upsert, para detectar reposición (0 → >0) por
    // variante existente y avisar a los suscriptores de "avísame cuando vuelva".
    const existingIds = variants.filter((v: any) => !v._delete && v.id).map((v: any) => Number(v.id))
    const prevStock = await getVariantStockMap(existingIds, supabase)

    // Upsert el resto
    const toUpsert: VariantUpsert[] = variants
      .filter((v: any) => !v._delete)
      .map((v: any) => ({
        ...(v.id ? { id: v.id } : {}),
        product_id: Number(id),
        tenant_id: adminUser.tenantId,
        weight: (v.weight || null) as VariantUpsert['weight'],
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

    if (toUpsert.length > 0) {
      const { error: variantError } = await upsertVariants(toUpsert, supabase)
      if (variantError) return NextResponse.json({ error: variantError.message }, { status: 500 })
    }

    // HU-105: variantes que pasaron de agotadas (≤0) a con stock (>0) → avisar a
    // los suscriptores pendientes (idempotente). Se AWAITea (serverless) pero no
    // tumba la respuesta si el correo falla.
    const replenished = variants.filter((v: any) => {
      if (v._delete || !v.id) return false
      const before = prevStock.get(Number(v.id)) ?? 0
      const after = Number(v.stock ?? 0)
      return before <= 0 && after > 0
    })
    if (replenished.length > 0) {
      const ec = await resolveEmailConfig(supabase, adminUser.tenantId).catch(() => null)
      if (ec) {
        const emailConfig = { apiKey: ec.apiKey, fromEmail: ec.fromEmail, storeName: ec.storeName, emailProvider: ec.provider, credentials: ec.credentials }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const options: string[] = Array.isArray((product as any).variant_options) ? (product as any).variant_options : []
        const locale = await getStoreDefaultLocale(supabase, adminUser.tenantId)
        for (const v of replenished) {
          const attrs = (v.attributes ?? {}) as Record<string, string>
          const variantLabel = options.map((o) => attrs[o]).filter(Boolean).join(' · ') || null
          await notifyBackInStock(
            supabase,
            Number(v.id),
            { productName: product.name, productUrl: null, variantLabel, locale },
            emailConfig,
          ).catch((e) => console.error('[products PATCH] back-in-stock:', e instanceof Error ? e.message : e))
        }
      }
    }
  }

  scheduleProductIndex(adminUser.tenantId, [Number(id)])
  return NextResponse.json(product)
}

async function handleDELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const adminUser = await getAdminUser()
  if (!adminUser) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const supabase = getAdminDb(adminUser.tenantId)

  // Eliminar variantes primero (FK)
  const { error } = await deleteProductWithVariants(Number(id), supabase)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}

// HU-515 · al publicar cambios se invalida el caché de borde del storefront.
export const PATCH = withStorefrontPurge(handlePATCH)
export const DELETE = withStorefrontPurge(handleDELETE)
