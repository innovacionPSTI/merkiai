import type { Db } from '../client'
import type { Category, ProductWithVariants } from '../types'

/**
 * Nota (E17/HU-156): las queries reciben el cliente `db` por parámetro. Por
 * defecto usan el cliente service-role actual (comportamiento idéntico al de
 * hoy), de modo que este refactor es no disruptivo. En multi-tenant, el llamador
 * pasará un `createTenantClient` (sujeto a RLS) sin cambiar estas funciones.
 */

export async function getProducts(
  filters: {
    featured?: boolean
    category_slug?: string
  } = {},
  db: Db,
) {
  const supabase = db
  let query = supabase
    .from('products')
    .select(
      `
      *,
      category:categories(*),
      variants:product_variants(*)
    `
    )
    .eq('active', true)
    .order('created_at', { ascending: false })

  if (filters?.featured) query = query.eq('featured', true)
  if (filters?.category_slug) {
    query = query.eq('categories.slug', filters.category_slug)
  }

  const { data, error } = await query
  if (error) throw error
  return data as unknown as ProductWithVariants[]
}

// ── HU-270 · Catálogo server-side (búsqueda + facetas + paginación en BD) ─────

export interface CatalogFacets {
  categories: { id: number; name: string }[]
  /** Atributos de variante con ≥2 valores (color/talla…) para filtrar. */
  attrFilters: { name: string; values: string[] }[]
  /** Rango de precio del catálogo (para el filtro de precio, HU-104). null si vacío. */
  priceBounds: { min: number; max: number } | null
}

/**
 * Facetas del catálogo (consulta ligera, separada del grid paginado):
 * categorías activas + valores de atributos de variantes activas de productos
 * activos. Solo lee `attributes` (no trae imágenes/descripciones).
 */
export async function getCatalogFacets(db: Db): Promise<CatalogFacets> {
  const supabase = db

  const [{ data: cats }, { data: variantRows }, { data: pMin }, { data: pMax }] = await Promise.all([
    supabase.from('categories').select('id, name').eq('active', true).order('order_index', { ascending: true }),
    supabase
      .from('product_variants')
      .select('attributes, products!inner(active)')
      .eq('active', true)
      .eq('products.active', true),
    // Límites de precio del catálogo (HU-104): producto más barato / más caro.
    supabase.from('products').select('min_price').eq('active', true).not('min_price', 'is', null).order('min_price', { ascending: true }).limit(1),
    supabase.from('products').select('max_price').eq('active', true).not('max_price', 'is', null).order('max_price', { ascending: false }).limit(1),
  ])

  const optionMap = new Map<string, Set<string>>()
  for (const row of (variantRows ?? []) as Array<{ attributes: unknown }>) {
    const attrs = (row.attributes && typeof row.attributes === 'object') ? row.attributes as Record<string, string> : null
    if (!attrs) continue
    for (const [k, v] of Object.entries(attrs)) {
      if (!v) continue
      if (!optionMap.has(k)) optionMap.set(k, new Set())
      optionMap.get(k)!.add(v)
    }
  }

  const attrFilters = [...optionMap.entries()]
    .filter(([, vals]) => vals.size >= 2)
    .map(([name, vals]) => ({ name, values: [...vals] }))

  const min = (pMin ?? [])[0]?.min_price
  const max = (pMax ?? [])[0]?.max_price
  const priceBounds = (typeof min === 'number' && typeof max === 'number') ? { min, max } : null

  return {
    categories: (cats ?? []).map((c: any) => ({ id: c.id, name: c.name })),
    attrFilters,
    priceBounds,
  }
}

export interface ProductsPageOpts {
  search?: string
  categoryId?: number | null
  /** Atributos seleccionados { Color: 'Rojo', Talla: 'M' }. */
  attrs?: Record<string, string>
  /** Rango de precio (HU-104): se filtra por solapamiento con [min_price, max_price]. */
  minPrice?: number | null
  maxPrice?: number | null
  sort?: string
  limit?: number
  offset?: number
  /**
   * HU-119 · ids por similitud semántica (en orden de relevancia). Se suman a las
   * coincidencias de texto y, con el orden por defecto, van primero.
   */
  semanticIds?: number[]
}

/** Máximo de resultados que se reordenan por relevancia en memoria (HU-119). */
const RELEVANCE_WINDOW = 60

export interface ProductsPage {
  products: ProductWithVariants[]
  total: number
}

/** Quita caracteres que romperían el filtro `or` de PostgREST. */
function sanitizeSearch(q: string): string {
  return q.replace(/[,()*\\]/g, ' ').trim()
}

/**
 * Página del catálogo filtrada/ordenada/paginada EN BD (HU-270). El precio se
 * ordena por `products.min_price` (denormalizado por trigger). Los atributos se
 * resuelven por intersección de `product_id` (una variante activa por atributo,
 * misma semántica que el filtro client-side v1).
 */
export async function getProductsPage(db: Db, opts: ProductsPageOpts = {}): Promise<ProductsPage> {
  const supabase = db
  const { search = '', categoryId = null, attrs = {}, minPrice = null, maxPrice = null, sort = 'destacados', limit = 12, offset = 0 } = opts

  // Resolución de atributos → conjunto de product_id candidatos (intersección).
  const activeAttrs = Object.entries(attrs).filter(([, v]) => v)
  let candidateIds: number[] | null = null
  for (const [k, v] of activeAttrs) {
    const { data } = await supabase
      .from('product_variants')
      .select('product_id')
      .eq('active', true)
      .contains('attributes', { [k]: v })
    const ids = new Set<number>((data ?? []).map((r: any) => r.product_id as number))
    candidateIds = candidateIds === null ? [...ids] : candidateIds.filter((id) => ids.has(id))
    if (candidateIds.length === 0) return { products: [], total: 0 }
  }

  let query = supabase
    .from('products')
    .select('*, category:categories(*), variants:product_variants(*)', { count: 'exact' })
    .eq('active', true)

  if (categoryId != null) query = query.eq('category_id', categoryId)
  if (candidateIds !== null) query = query.in('id', candidateIds)

  // HU-104 · rango de precio por solapamiento: el rango del producto
  // [min_price, max_price] intersecta [minPrice, maxPrice].
  if (minPrice != null) query = query.gte('max_price', minPrice)
  if (maxPrice != null) query = query.lte('min_price', maxPrice)

  const q = sanitizeSearch(search)
  const semantic = (opts.semanticIds ?? []).filter((n) => Number.isInteger(n) && n > 0).slice(0, 50)
  if (q && semantic.length) query = query.or(`id.in.(${semantic.join(',')}),name.ilike.*${q}*,description.ilike.*${q}*`)
  else if (q) query = query.or(`name.ilike.*${q}*,description.ilike.*${q}*`)

  // HU-119 · con búsqueda semántica y orden por defecto: relevancia (semánticos
  // primero en su orden, luego los de texto), paginado en memoria sobre una ventana.
  const byRelevance = !!q && semantic.length > 0 && !['precio-asc', 'precio-desc', 'nombre'].includes(sort)
  if (byRelevance) {
    query = query.order('featured', { ascending: false }).order('created_at', { ascending: false }).limit(RELEVANCE_WINDOW)
    const { data, error, count } = await query
    if (error) throw error
    const rank = new Map(semantic.map((id, i) => [id, i]))
    const rows = ((data ?? []) as unknown as ProductWithVariants[])
      .map((p, i) => ({ p, k: rank.has(p.id) ? rank.get(p.id)! : semantic.length + i }))
      .sort((a, b) => a.k - b.k)
      .map((x) => x.p)
    return { products: rows.slice(offset, offset + limit), total: Math.min(count ?? rows.length, RELEVANCE_WINDOW) }
  }

  switch (sort) {
    case 'precio-asc':  query = query.order('min_price', { ascending: true,  nullsFirst: false }); break
    case 'precio-desc': query = query.order('min_price', { ascending: false, nullsFirst: false }); break
    case 'nombre':      query = query.order('name', { ascending: true }); break
    default:            query = query.order('featured', { ascending: false }).order('created_at', { ascending: false })
  }

  query = query.range(offset, offset + limit - 1)

  const { data, error, count } = await query
  if (error) throw error
  return { products: (data ?? []) as unknown as ProductWithVariants[], total: count ?? 0 }
}

export interface ProductSuggestion {
  id: number
  name: string
  slug: string
  image_url: string | null
  min_price: number | null
}

/**
 * Sugerencias de autocompletado (HU-102): consulta ligera por nombre/descr.
 * Devuelve pocos campos (sin variantes) para respuestas rápidas. RLS por tenant.
 */
export async function suggestProducts(db: Db, search: string, limit = 6, semanticIds: number[] = []): Promise<ProductSuggestion[]> {
  const q = sanitizeSearch(search)
  if (q.length < 2) return []
  const semantic = semanticIds.filter((n) => Number.isInteger(n) && n > 0).slice(0, 20)
  const textFilter = `name.ilike.*${q}*,description.ilike.*${q}*`
  const { data } = await db
    .from('products')
    .select('id, name, slug, images, min_price')
    .eq('active', true)
    .or(semantic.length ? `id.in.(${semantic.join(',')}),${textFilter}` : textFilter)
    .order('featured', { ascending: false })
    .order('min_price', { ascending: true, nullsFirst: false })
    .limit(semantic.length ? Math.max(limit, semantic.length + limit) : limit)

  // HU-119 · con resultados semánticos: primero esos (en su orden), luego texto.
  const rank = new Map(semantic.map((id, i) => [id, i]))
  const rows = ((data ?? []) as any[])
    .map((p, i) => ({ p, k: rank.has(p.id) ? rank.get(p.id)! : semantic.length + i }))
    .sort((a, b) => a.k - b.k)
    .slice(0, limit)
    .map((x) => x.p)

  return rows.map((p: any) => {
    const imgs = Array.isArray(p.images) ? p.images as Array<{ url?: string }> : []
    return { id: p.id, name: p.name, slug: p.slug, image_url: imgs[0]?.url ?? null, min_price: p.min_price ?? null }
  })
}

export interface CartVariantInfo {
  variant_id: number
  product_id: number
  slug: string
  product_name: string
  price: number
  stock: number
  allow_backorder: boolean
  image_url: string | null
  weight: string | null
  weight_kg: number | null
  length_cm: number | null
  width_cm: number | null
  height_cm: number | null
}

/**
 * HU-112 · Datos actuales de variantes para re-agregar al carrito (repetir
 * pedido). Solo variantes activas de productos activos (RLS por tenant). Las
 * que no aparezcan están descontinuadas → se omiten en el reorder.
 */
export async function getVariantsForCart(db: Db, variantIds: number[]): Promise<CartVariantInfo[]> {
  const ids = [...new Set(variantIds.filter((n) => Number.isInteger(n) && n > 0))]
  if (ids.length === 0) return []
  const { data } = await db
    .from('product_variants')
    .select('id, price, stock, active, image_url, weight, weight_kg, length_cm, width_cm, height_cm, products!inner(id, slug, name, active, allow_backorder, images)')
    .in('id', ids)
    .eq('active', true)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows = (data ?? []) as any[]
  const out: CartVariantInfo[] = []
  for (const r of rows) {
    const p = Array.isArray(r.products) ? r.products[0] : r.products
    if (!p || p.active === false) continue
    const imgs = Array.isArray(p.images) ? (p.images as Array<{ url?: string }>) : []
    out.push({
      variant_id: r.id,
      product_id: p.id,
      slug: p.slug,
      product_name: p.name,
      price: Number(r.price),
      stock: Number(r.stock ?? 0),
      allow_backorder: !!p.allow_backorder,
      image_url: r.image_url ?? imgs[0]?.url ?? null,
      weight: r.weight ?? null,
      weight_kg: r.weight_kg ?? null,
      length_cm: r.length_cm ?? null,
      width_cm: r.width_cm ?? null,
      height_cm: r.height_cm ?? null,
    })
  }
  return out
}

export interface LowStockVariant {
  variant_id: number
  product_id: number
  product_name: string
  slug: string
  sku: string | null
  stock: number
}

/**
 * HU-106 · Variantes con stock bajo: activas, de productos activos que NO
 * permiten backorder, con `stock <= threshold`. Más baja primero. RLS por tenant.
 */
export async function getLowStockVariants(db: Db, threshold: number): Promise<LowStockVariant[]> {
  const t = Number.isFinite(threshold) ? Math.max(0, Math.floor(threshold)) : 5
  const { data } = await db
    .from('product_variants')
    .select('id, sku, stock, products!inner(id, slug, name, active, allow_backorder)')
    .eq('active', true)
    .lte('stock', t)
    .eq('products.active', true)
    .eq('products.allow_backorder', false)
    .order('stock', { ascending: true })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows = (data ?? []) as any[]
  const out: LowStockVariant[] = []
  for (const r of rows) {
    const p = Array.isArray(r.products) ? r.products[0] : r.products
    if (!p) continue
    out.push({ variant_id: r.id, product_id: p.id, product_name: p.name, slug: p.slug, sku: r.sku ?? null, stock: Number(r.stock ?? 0) })
  }
  return out
}

export async function getProductBySlug(slug: string, db: Db) {
  const supabase = db
  const { data, error } = await supabase
    .from('products')
    .select(
      `
      *,
      category:categories(*),
      variants:product_variants(*)
    `
    )
    .eq('slug', slug)
    .eq('active', true)
    .single()

  if (error) throw error
  return data as unknown as ProductWithVariants
}

export async function getFeaturedProducts(limit = 3, db: Db) {
  return getProducts({ featured: true }, db)
    .then((products) => products.slice(0, limit))
}

export interface BestSellingProduct {
  product_id: number
  product_name: string
  image_url: string | null
  slug: string | null
  total_sold: number
}

/**
 * Devuelve los N productos más vendidos agregando order_items por product_id.
 * Fallback: si no hay ventas, devuelve los productos más recientes activos.
 */
export async function getBestSellingProducts(
  limit = 4,
  db: Db,
): Promise<BestSellingProduct[]> {
  const supabase = db

  // Agrega ventas desde `orders.items` (JSONB): NO existe tabla `order_items`,
  // los ítems viven en el snapshot del pedido. Se cuenta la cantidad por
  // variante y se resuelve el producto vía `product_variants`.
  const { data: orders } = await supabase
    .from('orders')
    .select('items, status')
    .neq('status', 'cancelled')

  const qtyByVariant = new Map<number, number>()
  for (const o of orders ?? []) {
    const list = Array.isArray(o.items) ? (o.items as Array<{ variant_id?: number; qty?: number }>) : []
    for (const it of list) {
      if (!it?.variant_id) continue
      qtyByVariant.set(it.variant_id, (qtyByVariant.get(it.variant_id) ?? 0) + (Number(it.qty) || 0))
    }
  }

  if (qtyByVariant.size > 0) {
    const { data: variants } = await supabase
      .from('product_variants')
      .select('id, product_id')
      .in('id', [...qtyByVariant.keys()])

    const qtyByProduct = new Map<number, number>()
    for (const v of variants ?? []) {
      const pid = v.product_id as number
      qtyByProduct.set(pid, (qtyByProduct.get(pid) ?? 0) + (qtyByVariant.get(v.id as number) ?? 0))
    }

    if (qtyByProduct.size > 0) {
      const { data: products } = await supabase
        .from('products')
        .select('id, name, slug, images')
        .in('id', [...qtyByProduct.keys()])
        .eq('active', true)

      const sorted = (products ?? [])
        .map((p) => {
          const imgs = Array.isArray(p.images) ? (p.images as Array<{ url: string }>) : []
          return {
            product_id: p.id as number,
            product_name: p.name as string,
            image_url: imgs[0]?.url ?? null,
            slug: p.slug as string,
            total_sold: qtyByProduct.get(p.id as number) ?? 0,
          }
        })
        .sort((a, b) => b.total_sold - a.total_sold)
        .slice(0, limit)

      if (sorted.length > 0) return sorted
    }
  }

  // Fallback: productos más recientes
  const { data: fallback } = await supabase
    .from('products')
    .select('id, name, slug, images')
    .eq('active', true)
    .order('created_at', { ascending: false })
    .limit(limit)

  return (fallback ?? []).map((p) => {
    const imgs = Array.isArray(p.images) ? p.images as Array<{ url: string }> : []
    return {
      product_id: p.id as number,
      product_name: p.name as string,
      image_url: imgs[0]?.url ?? null,
      slug: p.slug as string,
      total_sold: 0,
    }
  })
}

/**
 * Devuelve todas las categorías activas ordenadas por order_index.
 * Usado en la home para los links de la sección "Tienda".
 */
export async function getCategories(db: Db): Promise<Category[]> {
  const supabase = db
  const { data, error } = await supabase
    .from('categories')
    .select('*')
    .eq('active', true)
    .order('order_index', { ascending: true })
  if (error) throw error
  return (data ?? []) as Category[]
}

export type CategoryWithChildren = Category & { children: CategoryWithChildren[] }

/**
 * HU-263 · Construye el árbol de categorías a partir de la lista plana
 * (pura, testeable). Las raíces son las de `parent_id` nulo o cuyo padre no está
 * en la lista (defensivo). Conserva el orden de entrada (ya viene por order_index).
 */
export function buildCategoryTree(categories: Category[]): CategoryWithChildren[] {
  const byId = new Map<number, CategoryWithChildren>()
  for (const c of categories) byId.set(c.id, { ...c, children: [] })
  const roots: CategoryWithChildren[] = []
  for (const c of categories) {
    const node = byId.get(c.id)!
    const parent = c.parent_id != null ? byId.get(c.parent_id) : undefined
    if (parent) parent.children.push(node)
    else roots.push(node)
  }
  return roots
}

/** HU-149 · asigna la clase de impuesto de un producto (dominio de catálogo, HU-197). */
export async function setProductTaxClass(db: Db, tenantId: string, productId: number, taxClassId: number | null): Promise<void> {
  const { error } = await (db as any).from('products').update({ tax_class_id: taxClassId }).eq('tenant_id', tenantId).eq('id', productId)
  if (error) throw new Error('No se pudo asignar la clase de impuesto.')
}
