/**
 * HU-140 · Recomendaciones personalizadas (motor híbrido, sin LLM).
 *
 * Señales del visitante (HU-136, con consentimiento): productos vistos, al
 * carrito y comprados. Fuentes candidatas, en orden de peso:
 *   1. «Se compra junto con X» — co-compra en pedidos pagados (180 días).
 *   2. «Porque viste X» — similitud con los vectores YA indexados (HU-137; no
 *      llama al proveedor de embeddings).
 *   3. «De la misma categoría que X».
 *   4. «Popular en la tienda» — más vendidos 30 días (arranque en frío, AC-2).
 * Cada recomendación lleva su porqué (AC-3). A/B (AC-4): la mitad de las sesiones
 * ve solo populares (grupo control) y los clics se registran con `ref`.
 */
import { createHash } from 'crypto'
import type { Db } from '../client'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any

export type RecReasonKind = 'bought_together' | 'similar' | 'same_category' | 'popular'
export interface RecCandidate { productId: number; kind: RecReasonKind; becauseOf?: number; score: number }
export interface Recommendation { productId: number; reason: { kind: RecReasonKind; productName?: string } }
export type RecArm = 'personal' | 'popular'

const WEIGHT: Record<RecReasonKind, number> = { bought_together: 4, similar: 3, same_category: 2, popular: 1 }

/** Grupo A/B estable por sesión (50/50). PURO. */
export function recArm(sessionId: string | null | undefined): RecArm {
  if (!sessionId) return 'personal'
  return parseInt(createHash('sha256').update(`rec:${sessionId}`).digest('hex').slice(0, 8), 16) % 2 === 0 ? 'personal' : 'popular'
}

/** Mezcla fuentes: puntaje por peso y posición, sin repetidos ni excluidos. PURO. */
export function rankRecommendations(cands: RecCandidate[], exclude: Set<number>, limit: number): RecCandidate[] {
  const best = new Map<number, RecCandidate>()
  for (const c of cands) {
    if (exclude.has(c.productId)) continue
    const s = WEIGHT[c.kind] * 10 + c.score
    const prev = best.get(c.productId)
    if (!prev || s > WEIGHT[prev.kind] * 10 + prev.score) best.set(c.productId, c)
  }
  return [...best.values()].sort((a, b) => (WEIGHT[b.kind] * 10 + b.score) - (WEIGHT[a.kind] * 10 + a.score)).slice(0, limit)
}

export interface RecSignals { viewed: number[]; carted: number[]; purchased: number[] }

/** Señales recientes de la sesión o del cliente (30 días). */
export async function loadRecSignals(db: Db, tenantId: string, who: { sessionId?: string | null; customerId?: string | null }): Promise<RecSignals> {
  if (!who.sessionId && !who.customerId) return { viewed: [], carted: [], purchased: [] }
  const since = new Date(Date.now() - 30 * 86400000).toISOString()
  let q = t(db).from('behavior_events').select('event, product_id').eq('tenant_id', tenantId).gte('created_at', since).order('created_at', { ascending: false }).limit(300)
  q = who.customerId ? q.eq('customer_id', who.customerId) : q.eq('session_id', who.sessionId)
  const { data } = await q.then((r: { error?: unknown }) => (r?.error ? { data: [] } : r))
  const s: RecSignals = { viewed: [], carted: [], purchased: [] }
  for (const e of (data ?? []) as Array<{ event: string; product_id: number | null }>) {
    if (!e.product_id) continue
    const list = e.event === 'view' ? s.viewed : e.event === 'add_to_cart' ? s.carted : e.event === 'purchase' ? s.purchased : null
    if (list && !list.includes(e.product_id)) list.push(e.product_id)
  }
  return s
}

async function coPurchased(db: Db, tenantId: string, seeds: number[]): Promise<RecCandidate[]> {
  if (!seeds.length) return []
  const since = new Date(Date.now() - 180 * 86400000).toISOString()
  // Pedidos que contienen alguna semilla (vía eventos de compra, ya por producto).
  const { data: rows } = await t(db).from('behavior_events').select('ref, product_id').eq('tenant_id', tenantId).eq('event', 'purchase').gte('created_at', since).in('product_id', seeds).limit(500)
  const refs = [...new Set(((rows ?? []) as Array<{ ref: string | null }>).map((r) => r.ref).filter(Boolean))] as string[]
  if (!refs.length) return []
  const { data: others } = await t(db).from('behavior_events').select('ref, product_id').eq('tenant_id', tenantId).eq('event', 'purchase').in('ref', refs.slice(0, 300)).limit(2000)
  const seedOf = new Map<string, number>()
  for (const r of (rows ?? []) as Array<{ ref: string; product_id: number }>) seedOf.set(r.ref, r.product_id)
  const count = new Map<number, { n: number; because: number }>()
  for (const r of (others ?? []) as Array<{ ref: string; product_id: number }>) {
    if (seeds.includes(r.product_id)) continue
    const c = count.get(r.product_id) ?? { n: 0, because: seedOf.get(r.ref)! }
    c.n++
    count.set(r.product_id, c)
  }
  return [...count].map(([productId, c]) => ({ productId, kind: 'bought_together' as const, becauseOf: c.because, score: Math.min(9, c.n) }))
}

async function similar(db: Db, tenantId: string, seeds: number[]): Promise<RecCandidate[]> {
  const out: RecCandidate[] = []
  for (const seed of seeds.slice(0, 3)) {
    try {
      const { data: row } = await t(db).from('product_embeddings').select('embedding, model, locale').eq('tenant_id', tenantId).eq('product_id', seed).limit(1).maybeSingle()
      if (!row?.embedding) continue
      const { data } = await t(db).rpc('match_product_embeddings', { p_query: row.embedding, p_model: row.model, p_locale: row.locale, p_limit: 8, p_min_similarity: 0.4 })
      for (const m of (data ?? []) as Array<{ product_id: number; similarity: number }>) {
        if (Number(m.product_id) !== seed) out.push({ productId: Number(m.product_id), kind: 'similar', becauseOf: seed, score: Math.round(Number(m.similarity) * 9) })
      }
    } catch { /* sin índice: se omite */ }
  }
  return out
}

async function sameCategory(db: Db, seeds: number[]): Promise<RecCandidate[]> {
  if (!seeds.length) return []
  const { data: seedRows } = await t(db).from('products').select('id, category_id').in('id', seeds.slice(0, 5))
  const catOf = new Map<number, number>()
  for (const r of (seedRows ?? []) as Array<{ id: number; category_id: number | null }>) if (r.category_id) catOf.set(r.category_id, r.id)
  if (!catOf.size) return []
  const { data } = await t(db).from('products').select('id, category_id').eq('active', true).in('category_id', [...catOf.keys()]).order('featured', { ascending: false }).limit(24)
  return ((data ?? []) as Array<{ id: number; category_id: number }>).map((p, i) => ({ productId: p.id, kind: 'same_category' as const, becauseOf: catOf.get(p.category_id), score: Math.max(0, 8 - i) }))
}

async function popular(db: Db, tenantId: string): Promise<RecCandidate[]> {
  const since = new Date(Date.now() - 30 * 86400000).toISOString()
  const { data } = await t(db).from('behavior_events').select('product_id').eq('tenant_id', tenantId).eq('event', 'purchase').gte('created_at', since).limit(3000)
  const count = new Map<number, number>()
  for (const r of (data ?? []) as Array<{ product_id: number | null }>) if (r.product_id) count.set(r.product_id, (count.get(r.product_id) ?? 0) + 1)
  let ranked = [...count].sort((a, b) => b[1] - a[1]).map(([id]) => id)
  if (ranked.length < 8) {
    const { data: feat } = await t(db).from('products').select('id').eq('active', true).order('featured', { ascending: false }).order('created_at', { ascending: false }).limit(12)
    ranked = [...ranked, ...((feat ?? []) as Array<{ id: number }>).map((p) => p.id).filter((id) => !ranked.includes(id))]
  }
  return ranked.slice(0, 12).map((productId, i) => ({ productId, kind: 'popular' as const, score: Math.max(0, 9 - i) }))
}

/**
 * Recomendaciones para la sesión/cliente (y producto actual en la ficha).
 * Solo productos ACTIVOS de la tienda (los nombres y la actividad se comprueban al final).
 */
export async function recommend(
  db: Db, tenantId: string,
  opts: { sessionId?: string | null; customerId?: string | null; productId?: number | null; limit?: number; arm?: RecArm },
): Promise<{ arm: RecArm; items: Recommendation[] }> {
  const limit = Math.min(opts.limit ?? 8, 12)
  const arm = opts.arm ?? recArm(opts.sessionId)
  const signals = await loadRecSignals(db, tenantId, opts)
  const seeds = [...new Set([...(opts.productId ? [opts.productId] : []), ...signals.carted, ...signals.viewed])].slice(0, 5)
  const exclude = new Set<number>([...seeds, ...signals.purchased])
  const cands: RecCandidate[] = arm === 'popular' || !seeds.length
    ? await popular(db, tenantId)
    : (await Promise.all([coPurchased(db, tenantId, seeds), similar(db, tenantId, seeds), sameCategory(db, seeds), popular(db, tenantId)])).flat()
  const ranked = rankRecommendations(cands, exclude, limit * 2)
  const ids = [...new Set([...ranked.map((r) => r.productId), ...ranked.map((r) => r.becauseOf).filter(Boolean) as number[]])]
  if (!ids.length) return { arm, items: [] }
  const { data: prods } = await t(db).from('products').select('id, name, active').in('id', ids)
  const info = new Map<number, { name: string; active: boolean }>(((prods ?? []) as Array<{ id: number; name: string; active: boolean }>).map((p) => [p.id, p]))
  const items = ranked.filter((r) => info.get(r.productId)?.active).slice(0, limit).map((r) => ({
    productId: r.productId,
    reason: { kind: r.kind, ...(r.becauseOf && info.get(r.becauseOf) ? { productName: info.get(r.becauseOf)!.name } : {}) },
  }))
  return { arm, items }
}

/** HU-140 AC-4 · resultado del A/B por grupo: sesiones con clic en recomendación y cuántas compraron. PURO. */
export function recommendationLift(events: Array<{ event: string; session_id: string; ref?: string | null }>): Record<RecArm, { sessions: number; converted: number; rate: number }> {
  const armOf = new Map<string, RecArm>()
  const bought = new Set<string>()
  for (const e of events) {
    if (e.event === 'view' && (e.ref === 'rec:personal' || e.ref === 'rec:popular')) armOf.set(e.session_id, e.ref.slice(4) as RecArm)
    if (e.event === 'purchase') bought.add(e.session_id)
  }
  const out = { personal: { sessions: 0, converted: 0, rate: 0 }, popular: { sessions: 0, converted: 0, rate: 0 } }
  for (const [s, arm] of armOf) { out[arm].sessions++; if (bought.has(s)) out[arm].converted++ }
  for (const a of ['personal', 'popular'] as const) out[a].rate = out[a].sessions ? Math.round((out[a].converted / out[a].sessions) * 100) / 100 : 0
  return out
}

export interface RecCard { id: number; slug: string; name: string; image_url: string | null; min_price: number | null; in_stock: boolean }

/** Tarjetas de productos activos en el orden pedido (catálogo de la tienda, RLS). */
export async function recommendationCards(db: Db, ids: number[]): Promise<RecCard[]> {
  if (!ids.length) return []
  const { data } = await t(db).from('products').select('id, slug, name, images, min_price, allow_backorder, variants:product_variants(active, stock)').eq('active', true).in('id', ids.slice(0, 24))
  const byId = new Map<number, RecCard>()
  for (const p of (data ?? []) as Array<{ id: number; slug: string; name: string; images?: Array<{ url?: string }> | null; min_price?: number | null; allow_backorder?: boolean | null; variants?: Array<{ active?: boolean | null; stock?: number | null }> | null }>) {
    const inStock = !!p.allow_backorder || (p.variants ?? []).some((v) => v.active !== false && (v.stock ?? 0) > 0)
    byId.set(p.id, { id: p.id, slug: p.slug, name: p.name, image_url: p.images?.[0]?.url ?? null, min_price: p.min_price ?? null, in_stock: inStock })
  }
  return ids.map((id) => byId.get(id)).filter(Boolean) as RecCard[]
}
