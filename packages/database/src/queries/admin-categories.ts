/** HU-439 · CRUD de categorías del panel admin (cliente admin con RLS por tenant). */
import type { PostgrestError } from '@supabase/supabase-js'
import type { Db } from '../client'
import type { Database } from '../types'

type CategoryRow = Database['public']['Tables']['categories']['Row']
type CategoryInsert = Database['public']['Tables']['categories']['Insert']
type CategoryUpdate = Database['public']['Tables']['categories']['Update']

/** Todas las categorías del tenant (activas o no) por orden. */
export async function listAllCategories(db: Db, columns = '*'): Promise<{ data: CategoryRow[] | null; error: PostgrestError | null }> {
  const { data, error } = await db.from('categories').select(columns).order('order_index')
  return { data: (data as unknown as CategoryRow[] | null) ?? null, error }
}

export async function listCategorySlugs(db: Db): Promise<Array<{ id: number; slug: string }>> {
  const { data } = await db.from('categories').select('id, slug')
  return (data ?? []) as Array<{ id: number; slug: string }>
}

export async function insertCategory(row: CategoryInsert, db: Db, columns = '*'): Promise<{ data: CategoryRow | null; error: PostgrestError | null }> {
  const { data, error } = await db.from('categories').insert(row).select(columns).single()
  return { data: (data as unknown as CategoryRow | null) ?? null, error }
}

export async function updateCategory(id: number, patch: CategoryUpdate, db: Db): Promise<{ data: CategoryRow | null; error: PostgrestError | null }> {
  const { data, error } = await db.from('categories').update(patch).eq('id', id).select().single()
  return { data: (data as CategoryRow | null) ?? null, error }
}

export async function patchCategory(id: number, patch: CategoryUpdate, db: Db): Promise<{ error: PostgrestError | null }> {
  const { error } = await db.from('categories').update(patch).eq('id', id)
  return { error }
}

export async function countProductsInCategory(id: number, db: Db): Promise<number> {
  const { count } = await db.from('products').select('*', { count: 'exact', head: true }).eq('category_id', id)
  return count ?? 0
}

export async function deleteCategory(id: number, db: Db): Promise<{ error: PostgrestError | null }> {
  const { error } = await db.from('categories').delete().eq('id', id)
  return { error }
}
