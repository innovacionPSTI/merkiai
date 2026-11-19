/**
 * HU-439 · CRUD de productos y variantes del panel admin. Reciben el cliente
 * del admin (RLS `*_admin_all` acotado al tenant).
 */
import type { PostgrestError } from '@supabase/supabase-js'
import type { Db } from '../client'
import type { Database } from '../types'

type ProductRow = Database['public']['Tables']['products']['Row']
type ProductInsert = Database['public']['Tables']['products']['Insert']
type ProductUpdate = Database['public']['Tables']['products']['Update']
type VariantInsert = Database['public']['Tables']['product_variants']['Insert']

export interface Result<T> { data: T | null; error: PostgrestError | null }

/** Producto con su categoría y variantes (`.single()`: sin fila → error). */
export async function getProductWithRelations(id: number, db: Db): Promise<Result<Record<string, unknown>>> {
  const { data, error } = await db.from('products').select('*, category:categories(*), variants:product_variants(*)').eq('id', id).single()
  return { data: (data as unknown as Record<string, unknown> | null) ?? null, error }
}

export async function getProductSlug(id: number, db: Db): Promise<string | null> {
  const { data } = await db.from('products').select('slug').eq('id', id).single()
  return (data?.slug as string | undefined) ?? null
}

export async function updateProduct(id: number, patch: ProductUpdate, db: Db): Promise<Result<ProductRow>> {
  const { data, error } = await db.from('products').update(patch).eq('id', id).select().single()
  return { data: (data as ProductRow | null) ?? null, error }
}

export async function insertProduct(row: ProductInsert, db: Db): Promise<Result<ProductRow>> {
  const { data, error } = await db.from('products').insert(row).select().single()
  return { data: (data as ProductRow | null) ?? null, error }
}

export async function countTenantProducts(db: Db, tenantId: string): Promise<number> {
  const { count } = await db.from('products').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId)
  return count ?? 0
}

/** Borra el producto y antes sus variantes (FK). */
export async function deleteProductWithVariants(id: number, db: Db): Promise<{ error: PostgrestError | null }> {
  await db.from('product_variants').delete().eq('product_id', id)
  const { error } = await db.from('products').delete().eq('id', id)
  return { error }
}

export async function deleteVariant(id: number, db: Db): Promise<void> {
  await db.from('product_variants').delete().eq('id', id)
}

/** Stock actual por variante. */
export async function getVariantStockMap(ids: number[], db: Db): Promise<Map<number, number>> {
  const out = new Map<number, number>()
  if (!ids.length) return out
  const { data } = await db.from('product_variants').select('id, stock').in('id', ids)
  for (const r of data ?? []) out.set(r.id as number, Number(r.stock ?? 0))
  return out
}

export async function upsertVariants(rows: VariantInsert[], db: Db): Promise<{ error: PostgrestError | null }> {
  const { error } = await db.from('product_variants').upsert(rows, { onConflict: 'id' })
  return { error }
}

export async function insertVariants(rows: VariantInsert[], db: Db): Promise<{ error: PostgrestError | null }> {
  const { error } = await db.from('product_variants').insert(rows)
  return { error }
}

/** Productos con categoría y variantes para exportar (orden de creación). */
export async function listProductsForExport(db: Db): Promise<Result<Array<Record<string, unknown>>>> {
  const { data, error } = await db
    .from('products')
    .select('slug, name, description, featured, active, seo_title, seo_desc, images, variant_options, category:categories(name), variants:product_variants(*)')
    .order('created_at', { ascending: true })
  return { data: (data as unknown as Array<Record<string, unknown>> | null) ?? null, error }
}

// ── importación y acciones en lote ───────────────────────────────────────────

/** Productos del tenant con slug y variantes (id, sku, atributos) para importar. */
export async function listProductsForImport(db: Db): Promise<Array<{ id: number; slug: string; variants: Array<{ id: number; sku: string | null; attributes: Record<string, string> | null }> }>> {
  const { data } = await db.from('products').select('id, slug, variants:product_variants(id, sku, attributes)')
  return (data ?? []) as unknown as Array<{ id: number; slug: string; variants: Array<{ id: number; sku: string | null; attributes: Record<string, string> | null }> }>
}

/** Patch de producto sin devolver la fila. */
export async function patchProduct(id: number, patch: ProductUpdate, db: Db): Promise<{ error: PostgrestError | null }> {
  const { error } = await db.from('products').update(patch).eq('id', id)
  return { error }
}

/** Borra solo el producto (p. ej. revertir un alta fallida sin variantes). */
export async function deleteProduct(id: number, db: Db): Promise<void> {
  await db.from('products').delete().eq('id', id)
}

export async function updateVariant(id: number, patch: Database['public']['Tables']['product_variants']['Update'], db: Db): Promise<{ error: PostgrestError | null }> {
  const { error } = await db.from('product_variants').update(patch).eq('id', id)
  return { error }
}

/** Mismo cambio en varios productos. */
export async function patchProducts(ids: number[], patch: ProductUpdate, db: Db): Promise<{ error: PostgrestError | null }> {
  const { error } = await db.from('products').update(patch).in('id', ids)
  return { error }
}

/** Borra varios productos y antes sus variantes (FK). */
export async function deleteProductsWithVariants(ids: number[], db: Db): Promise<{ error: PostgrestError | null }> {
  await db.from('product_variants').delete().in('product_id', ids)
  const { error } = await db.from('products').delete().in('id', ids)
  return { error }
}

/** Todas las categorías del tenant (id, nombre), activas o no. */
export async function listCategoryNames(db: Db): Promise<Array<{ id: number; name: string }>> {
  const { data } = await db.from('categories').select('id, name')
  return (data ?? []) as Array<{ id: number; name: string }>
}
