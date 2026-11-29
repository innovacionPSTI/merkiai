/**
 * HU-439 · Lecturas de las páginas del panel admin (listados, opciones de
 * selectores y árboles de contenido). Cliente admin con RLS por tenant.
 */
import type { Db } from '../client'
import type { Database } from '../types'

type T<N extends keyof Database['public']['Tables']> = Database['public']['Tables'][N]['Row']

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>

// ── productos ────────────────────────────────────────────────────────────────

export async function getProductName(id: number, db: Db): Promise<string | null> {
  const { data } = await db.from('products').select('name').eq('id', id).single()
  return (data?.name as string | undefined) ?? null
}

/** Producto con variantes para el formulario de edición (o `null`). */
export async function getProductForEdit(id: number, db: Db): Promise<Row | null> {
  const { data } = await db.from('products').select('*, variants:product_variants(*)').eq('id', id).single()
  return (data as Row | null) ?? null
}

/** Listado del panel con variantes y categoría (búsqueda por nombre). */
export async function listAdminProducts(db: Db, opts: { q?: string } = {}): Promise<Row[]> {
  let query = db.from('products').select('*, variants:product_variants(*), category:categories(name)').order('created_at', { ascending: false })
  if (opts.q) query = query.ilike('name', `%${opts.q}%`)
  const { data } = await query
  return (data ?? []) as Row[]
}

/** Productos activos (id, nombre) para selectores. */
export async function listActiveProductOptions(db: Db): Promise<Array<{ id: number; name: string }>> {
  const { data } = await db.from('products').select('id, name').eq('active', true).order('name')
  return (data ?? []) as Array<{ id: number; name: string }>
}

/** Nombre de producto por id. */
export async function getProductNames(ids: number[], db: Db): Promise<Record<number, string>> {
  const out: Record<number, string> = {}
  if (!ids.length) return out
  const { data } = await db.from('products').select('id, name').in('id', ids)
  for (const p of data ?? []) out[p.id as number] = p.name as string
  return out
}

/** Variantes activas como opciones "Producto · Variante". */
export async function listActiveVariantOptions(db: Db, limit = 500): Promise<Array<{ id: number; label: string }>> {
  const { data } = await db.from('product_variants').select('id, label, products!inner(name)').eq('active', true).limit(limit)
  return ((data ?? []) as Row[]).map((v) => {
    const p = Array.isArray(v.products) ? v.products[0] : v.products
    return { id: v.id as number, label: `${p?.name ?? 'Producto'}${v.label ? ` · ${v.label}` : ''}` }
  })
}

// ── categorías ───────────────────────────────────────────────────────────────

/** Categorías (id, nombre) por nombre; `activeOnly` filtra las activas. */
export async function listCategoryOptions(db: Db, opts: { activeOnly?: boolean } = {}): Promise<Array<{ id: number; name: string }>> {
  let q = db.from('categories').select('id, name')
  if (opts.activeOnly) q = q.eq('active', true)
  const { data } = await q.order('name')
  return (data ?? []) as Array<{ id: number; name: string }>
}

// ── medios, navegación y contenido ───────────────────────────────────────────

export async function listMediaAssets(db: Db, limit = 200): Promise<T<'media_assets'>[]> {
  const { data } = await db.from('media_assets').select('*').order('created_at', { ascending: false }).limit(limit)
  return (data ?? []) as T<'media_assets'>[]
}

export async function listNavItems(db: Db): Promise<T<'nav_items'>[]> {
  const { data } = await db.from('nav_items').select('*').order('order_index')
  return (data ?? []) as T<'nav_items'>[]
}

/** Páginas del sitio (columnas del Constructor) por orden. */
export async function listPagesForBuilder(db: Db): Promise<Row[]> {
  // HU-324 · `*` incluye `og_image_url` cuando la migración e17/90 corrió (sin romper antes).
  const { data } = await db.from('pages').select('*').order('order_index')
  return (data ?? []) as Row[]
}

/** Fila completa de `store_config` (o `null`). */
export async function getStoreConfigRow(db: Db): Promise<Row | null> {
  const { data } = await db.from('store_config').select('*').maybeSingle()
  return (data as Row | null) ?? null
}

/** Árbol completo de contenido: páginas, navegación, secciones e ítems. */
export async function getContentTree(db: Db): Promise<{ pages: T<'pages'>[]; navItems: T<'nav_items'>[]; sections: T<'page_sections'>[]; items: T<'section_items'>[] }> {
  const [pages, navItems, sections, items] = await Promise.all([
    db.from('pages').select('*').order('order_index'),
    db.from('nav_items').select('*').order('order_index'),
    db.from('page_sections').select('*').order('order_index'),
    db.from('section_items').select('*').order('order_index'),
  ])
  return {
    pages: (pages.data ?? []) as T<'pages'>[], navItems: (navItems.data ?? []) as T<'nav_items'>[],
    sections: (sections.data ?? []) as T<'page_sections'>[], items: (items.data ?? []) as T<'section_items'>[],
  }
}
