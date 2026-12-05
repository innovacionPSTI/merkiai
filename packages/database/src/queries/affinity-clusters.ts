/**
 * HU-141 · Segmentación por afinidad (clustering k-means determinista).
 *
 * Rasgos por cliente: preferencia por categorías (compras ×3, carrito ×2,
 * vistas ×1; eventos solo con consentimiento, HU-136) + recencia, frecuencia y
 * gasto (RFM) normalizados. Se elige k (2–5) por silueta. Privacidad (AC-4):
 * solo se muestran rasgos AGREGADOS y los grupos con menos de 5 clientes se
 * descartan. El comerciante nombra y guarda los segmentos (AC-3).
 */
import type { Db } from '../client'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any

export const MIN_CUSTOMERS = 20
export const MIN_CLUSTER_SIZE = 5
const MAX_CATEGORIES = 8

export interface AffinityProfile {
  customerId: string
  categories: Record<number, number>   // categoría → peso
  orders: number
  spend: number
  lastOrderAt: string | null
}

export interface ClusterTraits {
  topCategories: Array<{ id: number; name: string; share: number }>
  avgOrders: number
  avgSpend: number
  medianRecencyDays: number | null
}

export interface AffinityCluster { key: number; suggestedName: string; size: number; traits: ClusterTraits; customerIds: string[] }
export interface AffinityResult { customers: number; k: number; silhouette: number; clusters: AffinityCluster[]; discarded: number }

/** PRNG determinista (mulberry32). */
function rng(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296 }
}
const dist2 = (a: number[], b: number[]) => a.reduce((s, v, i) => s + (v - b[i]) ** 2, 0)

/** k-means con inicialización k-means++ determinista. PURO. */
export function kmeans(points: number[][], k: number, seed = 42, iters = 60): { labels: number[]; centroids: number[][] } {
  const rand = rng(seed)
  const centroids: number[][] = [points[Math.floor(rand() * points.length)]]
  while (centroids.length < k) {
    const d = points.map((p) => Math.min(...centroids.map((c) => dist2(p, c))))
    const total = d.reduce((a, b) => a + b, 0)
    if (total === 0) { centroids.push(points[Math.floor(rand() * points.length)]); continue }
    let r = rand() * total, i = 0
    while (r > d[i] && i < d.length - 1) { r -= d[i]; i++ }
    centroids.push(points[i])
  }
  let labels = points.map(() => 0)
  for (let it = 0; it < iters; it++) {
    const next = points.map((p) => centroids.reduce((best, c, j) => (dist2(p, c) < dist2(p, centroids[best]) ? j : best), 0))
    const changed = next.some((l, i) => l !== labels[i])
    labels = next
    for (let j = 0; j < k; j++) {
      const members = points.filter((_, i) => labels[i] === j)
      if (members.length) centroids[j] = members[0].map((_, d) => members.reduce((s, m) => s + m[d], 0) / members.length)
    }
    if (!changed && it > 0) break
  }
  return { labels, centroids }
}

/** Silueta media (muestra ≤ 300 puntos). PURO. */
export function silhouette(points: number[][], labels: number[]): number {
  const idx = points.map((_, i) => i).filter((i) => i % Math.max(1, Math.floor(points.length / 300)) === 0)
  const ks = [...new Set(labels)]
  if (ks.length < 2) return 0
  let sum = 0
  for (const i of idx) {
    const mean = (k: number) => { const m = points.map((p, j) => [p, j] as const).filter(([, j]) => labels[j] === k && j !== i); return m.length ? m.reduce((s, [p]) => s + Math.sqrt(dist2(points[i], p)), 0) / m.length : 0 }
    const a = mean(labels[i])
    const b = Math.min(...ks.filter((k) => k !== labels[i]).map(mean))
    sum += Math.max(a, b) > 0 ? (b - a) / Math.max(a, b) : 0
  }
  return sum / idx.length
}

/** Vectores normalizados: categorías principales (proporción) + RFM. PURO. */
export function featureVectors(profiles: AffinityProfile[], now = Date.now()): { vectors: number[][]; categoryIds: number[] } {
  const totals = new Map<number, number>()
  for (const p of profiles) for (const [c, w] of Object.entries(p.categories)) totals.set(Number(c), (totals.get(Number(c)) ?? 0) + w)
  const categoryIds = [...totals].sort((a, b) => b[1] - a[1]).slice(0, MAX_CATEGORIES).map(([c]) => c)
  const maxOrders = Math.max(1, ...profiles.map((p) => p.orders))
  const maxAvg = Math.max(1, ...profiles.map((p) => (p.orders ? p.spend / p.orders : 0)))
  const vectors = profiles.map((p) => {
    const sum = Object.values(p.categories).reduce((a, b) => a + b, 0) || 1
    const cats = categoryIds.map((c) => (p.categories[c] ?? 0) / sum)
    const recency = p.lastOrderAt ? Math.min(1, (now - Date.parse(p.lastOrderAt)) / (365 * 86400000)) : 1
    const freq = Math.log1p(p.orders) / Math.log1p(maxOrders)
    const money = p.orders ? Math.log1p(p.spend / p.orders) / Math.log1p(maxAvg) : 0
    return [...cats, recency, freq, money]
  })
  return { vectors, categoryIds }
}

function nameFor(tr: ClusterTraits): string {
  const freq = tr.avgOrders >= 3 ? 'Frecuentes' : tr.avgOrders >= 1.5 ? 'Recurrentes' : tr.avgOrders > 0 ? 'Ocasionales' : 'Exploradores'
  const cold = tr.medianRecencyDays != null && tr.medianRecencyDays > 180 ? ' por reactivar' : ''
  const cat = tr.topCategories[0]?.name
  return `${freq}${cold}${cat ? ` · ${cat}` : ''}`.slice(0, 60)
}

/** Agrupa perfiles y describe cada grupo. PURO (salvo `now`). */
export function clusterProfiles(profiles: AffinityProfile[], categoryNames: Map<number, string>, now = Date.now()): AffinityResult {
  if (profiles.length < MIN_CUSTOMERS) return { customers: profiles.length, k: 0, silhouette: 0, clusters: [], discarded: profiles.length }
  const { vectors, categoryIds } = featureVectors(profiles, now)
  let best = { k: 2, s: -1, labels: [] as number[] }
  for (let k = 2; k <= Math.min(5, Math.floor(profiles.length / MIN_CLUSTER_SIZE)); k++) {
    const { labels } = kmeans(vectors, k)
    const s = silhouette(vectors, labels)
    if (s > best.s + 0.02) best = { k, s, labels }
  }
  const groups = new Map<number, number[]>()
  best.labels.forEach((l, i) => groups.set(l, [...(groups.get(l) ?? []), i]))
  let discarded = 0
  const clusters: AffinityCluster[] = []
  for (const idx of groups.values()) {
    if (idx.length < MIN_CLUSTER_SIZE) { discarded += idx.length; continue }
    const members = idx.map((i) => profiles[i])
    const catTotals = new Map<number, number>()
    for (const m of members) {
      const sum = Object.values(m.categories).reduce((a, b) => a + b, 0) || 1
      for (const c of categoryIds) catTotals.set(c, (catTotals.get(c) ?? 0) + (m.categories[c] ?? 0) / sum)
    }
    const recencies = members.filter((m) => m.lastOrderAt).map((m) => Math.round((now - Date.parse(m.lastOrderAt!)) / 86400000)).sort((a, b) => a - b)
    const traits: ClusterTraits = {
      topCategories: [...catTotals].map(([id, v]) => ({ id, name: categoryNames.get(id) ?? `#${id}`, share: Math.round((v / members.length) * 100) / 100 }))
        .filter((c) => c.share >= 0.15).sort((a, b) => b.share - a.share).slice(0, 3),
      avgOrders: Math.round((members.reduce((s, m) => s + m.orders, 0) / members.length) * 10) / 10,
      avgSpend: Math.round(members.reduce((s, m) => s + (m.orders ? m.spend / m.orders : 0), 0) / members.length),
      medianRecencyDays: recencies.length ? recencies[Math.floor(recencies.length / 2)] : null,
    }
    clusters.push({ key: 0, suggestedName: nameFor(traits), size: members.length, traits, customerIds: members.map((m) => m.customerId) })
  }
  clusters.sort((a, b) => b.size - a.size).forEach((c, i) => { c.key = i })
  return { customers: profiles.length, k: best.k, silhouette: Math.round(best.s * 100) / 100, clusters, discarded }
}

/** Perfiles de clientes con pedidos pagados o eventos con sesión iniciada (365 días). */
export async function loadCustomerProfiles(db: Db, tenantId: string, days = 365): Promise<{ profiles: AffinityProfile[]; categoryNames: Map<number, string> }> {
  const since = new Date(Date.now() - days * 86400000).toISOString()
  const [{ data: orders }, { data: events }] = await Promise.all([
    t(db).from('orders').select('customer_id, total, created_at, payment_status, items').eq('tenant_id', tenantId).not('customer_id', 'is', null).gte('created_at', since).limit(10000),
    t(db).from('behavior_events').select('customer_id, event, product_id').eq('tenant_id', tenantId).not('customer_id', 'is', null).gte('created_at', since).limit(50000),
  ]).then((rs) => rs.map((r) => (r?.error ? { data: [] } : r)))
  const variantIds = [...new Set(((orders ?? []) as Array<{ items?: Array<{ variant_id?: number }> }>).flatMap((o) => (o.items ?? []).map((i) => i.variant_id).filter(Boolean) as number[]))]
  const productOfVariant = new Map<number, number>()
  for (let i = 0; i < variantIds.length; i += 500) {
    const { data } = await t(db).from('product_variants').select('id, product_id').in('id', variantIds.slice(i, i + 500))
    for (const v of (data ?? []) as Array<{ id: number; product_id: number }>) productOfVariant.set(v.id, v.product_id)
  }
  const productIds = [...new Set([...productOfVariant.values(), ...((events ?? []) as Array<{ product_id: number | null }>).map((e) => e.product_id).filter(Boolean) as number[]])]
  const categoryOf = new Map<number, number>()
  for (let i = 0; i < productIds.length; i += 500) {
    const { data } = await t(db).from('products').select('id, category_id').in('id', productIds.slice(i, i + 500))
    for (const p of (data ?? []) as Array<{ id: number; category_id: number | null }>) if (p.category_id) categoryOf.set(p.id, p.category_id)
  }
  const byCustomer = new Map<string, AffinityProfile>()
  const get = (id: string) => byCustomer.get(id) ?? byCustomer.set(id, { customerId: id, categories: {}, orders: 0, spend: 0, lastOrderAt: null }).get(id)!
  const add = (p: AffinityProfile, productId: number | undefined, w: number) => { const c = productId ? categoryOf.get(productId) : undefined; if (c) p.categories[c] = (p.categories[c] ?? 0) + w }
  for (const o of (orders ?? []) as Array<{ customer_id: string; total: number; created_at: string; payment_status: string | null; items?: Array<{ variant_id?: number }> }>) {
    if (o.payment_status !== 'approved') continue
    const p = get(o.customer_id)
    p.orders++; p.spend += Number(o.total) || 0
    if (!p.lastOrderAt || o.created_at > p.lastOrderAt) p.lastOrderAt = o.created_at
    for (const it of o.items ?? []) add(p, it.variant_id ? productOfVariant.get(it.variant_id) : undefined, 3)
  }
  for (const e of (events ?? []) as Array<{ customer_id: string; event: string; product_id: number | null }>) {
    if (!e.product_id || e.event === 'purchase') continue
    add(get(e.customer_id), e.product_id, e.event === 'add_to_cart' ? 2 : 1)
  }
  const catIds = [...new Set([...categoryOf.values()])]
  const categoryNames = new Map<number, string>()
  if (catIds.length) {
    const { data } = await t(db).from('categories').select('id, name').in('id', catIds)
    for (const c of (data ?? []) as Array<{ id: number; name: string }>) categoryNames.set(c.id, c.name)
  }
  const profiles = [...byCustomer.values()].filter((p) => p.orders > 0 || Object.keys(p.categories).length > 0)
  return { profiles, categoryNames }
}

/** Guarda un grupo como segmento 'cluster' con sus rasgos y miembros. */
export async function saveAffinitySegment(db: Db, tenantId: string, cluster: AffinityCluster, name: string): Promise<number> {
  const { data, error } = await t(db).from('customer_segments')
    .insert({ tenant_id: tenantId, name: name.trim().slice(0, 80) || cluster.suggestedName, type: 'cluster', rules: {}, traits: cluster.traits })
    .select('id').single()
  if (error) throw error
  const id = (data as { id: number }).id
  for (let i = 0; i < cluster.customerIds.length; i += 500) {
    await t(db).from('customer_segment_members').insert(cluster.customerIds.slice(i, i + 500).map((customer_id) => ({ tenant_id: tenantId, segment_id: id, customer_id })))
  }
  return id
}
