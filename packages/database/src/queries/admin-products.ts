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
