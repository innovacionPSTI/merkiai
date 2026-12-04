/**
 * HU-137 / HU-473 / HU-119 · Índice vectorial de productos (migración e17/99).
 *
 * - Solo contenido del COMERCIANTE de productos ACTIVOS (nombre, categoría,
 *   descripción, opciones de variante, SEO). Nunca reseñas ni datos de clientes
 *   (HU-473 AC-2/AC-3: lo aportado por terceros no entra al índice).
 * - Idempotente por huella del contenido + modelo: reindexar solo lo que cambió.
 * - Fail-safe: cualquier falla deja la búsqueda por texto (HU-119 AC-2).
 */
import { createHash } from 'crypto'
import type { Db } from '../client'
import type { EmbeddingProvider } from '../providers/ai/embeddings'
import { safeLog } from '../lib/redact'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const any = (db: Db) => db as any

export const DEFAULT_EMBED_LOCALE = 'default'
const BATCH = 64

export interface ProductForIndex {
  id: number
  name: string
  description?: string | null
  category?: string | null
  seo_title?: string | null
  seo_desc?: string | null
  /** Opciones de variante, p. ej. { Color: ['Rojo','Azul'] }. */
  options?: Record<string, string[]>
}

const norm = (s: unknown, n: number) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, n) : '')

/** Documento que se embebe (determinista: misma entrada → mismo texto → misma huella). */
export function buildProductEmbeddingDoc(p: ProductForIndex): string {
  const parts = [norm(p.name, 200)]
  const cat = norm(p.category, 120)
  if (cat) parts.push(`Categoría: ${cat}`)
  const opts = Object.entries(p.options ?? {})
    .map(([k, vs]) => [norm(k, 60), [...new Set((vs ?? []).map((v) => norm(v, 60)).filter(Boolean))].sort().slice(0, 20)] as const)
    .filter(([k, vs]) => k && vs.length)
    .sort(([a], [b]) => a.localeCompare(b))
  for (const [k, vs] of opts) parts.push(`${k}: ${vs.join(', ')}`)
  const seo = [norm(p.seo_title, 120), norm(p.seo_desc, 300)].filter(Boolean).join('. ')
  if (seo) parts.push(seo)
  const desc = norm(p.description, 4000)
  if (desc) parts.push(desc)
  return parts.filter(Boolean).join('\n')
}

export function contentHash(doc: string, model: string): string {
  return createHash('sha256').update(`${model}\n${doc}`).digest('hex').slice(0, 32)
}

/** Carga productos activos (todos o los indicados) con categoría y opciones de variante. */
export async function loadProductsForIndex(db: Db, tenantId: string, ids?: number[]): Promise<ProductForIndex[]> {
  let q = any(db)
    .from('products')
    .select('id, name, description, seo_title, seo_desc, category:categories(name), variants:product_variants(attributes, active)')
    .eq('tenant_id', tenantId)
    .eq('active', true)
    .order('id', { ascending: true })
    .limit(2000)
  if (ids?.length) q = q.in('id', ids)
  const { data, error } = await q
  if (error) throw new Error('No se pudieron leer los productos para indexar')
  return (data ?? []).map((p: Record<string, unknown>) => {
    const options: Record<string, string[]> = {}
    for (const v of (p.variants as Array<{ attributes?: Record<string, unknown> | null; active?: boolean }> | null) ?? []) {
      if (v.active === false) continue
      for (const [k, val] of Object.entries(v.attributes ?? {})) {
        if (typeof val === 'string' && val) options[k] = [...(options[k] ?? []), val]
      }
    }
    const cat = p.category as { name?: string } | null
    return { id: p.id as number, name: p.name as string, description: p.description as string | null, seo_title: p.seo_title as string | null, seo_desc: p.seo_desc as string | null, category: cat?.name ?? null, options }
  })
}

export interface IndexResult { indexed: number; skipped: number; failed: number; tokens: number }

/**
 * Indexa (o reindexa) productos: embebe solo los que cambiaron para el modelo
 * actual y hace upsert. Nunca lanza por fallas del proveedor: las cuenta.
 */
export async function indexProducts(
  db: Db, tenantId: string, provider: EmbeddingProvider, products: ProductForIndex[], locale = DEFAULT_EMBED_LOCALE,
): Promise<IndexResult> {
  const res: IndexResult = { indexed: 0, skipped: 0, failed: 0, tokens: 0 }
  if (products.length === 0) return res
  const docs = products.map((p) => {
    const doc = buildProductEmbeddingDoc(p)
    return { id: p.id, doc, hash: contentHash(doc, provider.model) }
  })

  const { data: existing } = await any(db)
    .from('product_embeddings')
    .select('product_id, content_hash, model')
    .eq('tenant_id', tenantId)
    .eq('locale', locale)
    .in('product_id', docs.map((d) => d.id))
  const known = new Map<number, string>(((existing ?? []) as Array<{ product_id: number; content_hash: string; model: string }>)
    .filter((e) => e.model === provider.model).map((e) => [e.product_id, e.content_hash]))
  const pending = docs.filter((d) => known.get(d.id) !== d.hash)
  res.skipped = docs.length - pending.length

  for (let i = 0; i < pending.length; i += BATCH) {
    const chunk = pending.slice(i, i + BATCH)
    try {
      const { vectors, usage } = await provider.embed({ inputs: chunk.map((c) => c.doc), kind: 'document' })
      res.tokens += usage.inputTokens
      const rows = chunk.map((c, j) => ({
        tenant_id: tenantId, product_id: c.id, locale, model: provider.model,
        embedding: JSON.stringify(vectors[j]), content_hash: c.hash, source: 'catalog', updated_at: new Date().toISOString(),
      }))
      const { error } = await any(db).from('product_embeddings').upsert(rows, { onConflict: 'tenant_id,product_id,locale' })
      if (error) { res.failed += chunk.length; continue }
      res.indexed += chunk.length
    } catch (e) {
      res.failed += chunk.length
      safeLog('warn', 'ai', 'ai.embed_text.index_failed', { tenantId, count: chunk.length, code: (e as { code?: string })?.code })
    }
  }
  return res
}

/** Quita del índice productos borrados o desactivados. */
export async function removeProductEmbeddings(db: Db, tenantId: string, productIds: number[]): Promise<void> {
  if (!productIds.length) return
  await any(db).from('product_embeddings').delete().eq('tenant_id', tenantId).in('product_id', productIds)
}

/** Estado del índice para el panel: total indexado con el modelo actual vs. productos activos. */
export async function getEmbeddingCoverage(db: Db, tenantId: string, model: string): Promise<{ indexed: number; otherModel: number }> {
  const { data } = await any(db).from('product_embeddings').select('model').eq('tenant_id', tenantId)
  const rows = (data ?? []) as Array<{ model: string }>
  const indexed = rows.filter((r) => r.model === model).length
  return { indexed, otherModel: rows.length - indexed }
}

export interface SemanticMatch { product_id: number; similarity: number }

/**
 * HU-119 · ids de productos por similitud con la consulta (tienda del JWT, solo
 * activos, mismo modelo). `null` = no disponible → el llamador usa texto completo.
 */
export async function semanticProductMatches(
  db: Db, provider: EmbeddingProvider | null, query: string,
  opts: { limit?: number; minSimilarity?: number; locale?: string; timeoutMs?: number } = {},
): Promise<SemanticMatch[] | null> {
  const q = norm(query, 300)
  if (!provider || q.length < 3) return null
  try {
    const { vectors } = await provider.embed({ inputs: [q], kind: 'query', timeoutMs: opts.timeoutMs ?? 2_500 })
    const { data, error } = await any(db).rpc('match_product_embeddings', {
      p_query: JSON.stringify(vectors[0]), p_model: provider.model, p_locale: opts.locale ?? DEFAULT_EMBED_LOCALE,
      p_limit: opts.limit ?? 24, p_min_similarity: opts.minSimilarity ?? 0.3,
    })
    if (error) return null
    return ((data ?? []) as SemanticMatch[]).map((r) => ({ product_id: Number(r.product_id), similarity: Number(r.similarity) }))
  } catch {
    return null
  }
}

/** Combina resultados: semánticos primero (por similitud), luego los de texto que falten. */
export function mergeSearchIds(semantic: number[], text: number[], limit: number): number[] {
  const out: number[] = []
  for (const id of [...semantic, ...text]) if (!out.includes(id)) out.push(id)
  return out.slice(0, limit)
}
