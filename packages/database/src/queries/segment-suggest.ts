/**
 * HU-295 (cierre) · Sugerir la audiencia de una campaña VIP.
 *
 * A partir del ALCANCE de la campaña (productos y categorías) el sistema puntúa
 * los segmentos existentes y propone segmentos nuevos —por reglas («recurrentes
 * de alto ticket», «mejores clientes», «compradores recientes») y por afinidad
 * con las categorías de la campaña— con su tamaño estimado. Nada se crea ni se
 * envía solo: el comerciante revisa y confirma (AC-2). La respuesta no lista
 * clientes (solo tamaños y motivos).
 *
 * Puntaje de una audiencia (0–100) = 70 % afinidad media de sus miembros con las
 * categorías del alcance + 30 % proporción de miembros activos en los últimos 90
 * días. Sin categorías en el alcance, cuenta solo la actividad.
 */
import type { Db } from '../client'
import { computeSegmentMembers, aggregateCustomerStats, listSegments, createSegment, recalcSegment, addSegmentMembers, type CustomerStats, type SegmentRules } from './segments'
import { loadCustomerProfiles, type AffinityProfile } from './affinity-clusters'

export const MIN_SUGGESTED_SIZE = 5
const ACTIVE_DAYS = 90

export interface SegmentSuggestion {
  kind: 'existing' | 'rules' | 'affinity'
  key: string
  name: string
  size: number
  /** 0–100. */
  score: number
  /** Afinidad media con el alcance (0–100) y % de activos (0–100). */
  affinityPct: number
  activePct: number
  reason: string
  segmentId?: number
  rules?: SegmentRules
  categoryIds?: number[]
}

/** Percentil (0–1) por interpolación lineal. PURA. */
export function segmentPercentile(values: number[], p: number): number {
  if (!values.length) return 0
  const s = [...values].sort((a, b) => a - b)
  const i = Math.min(s.length - 1, Math.max(0, p * (s.length - 1)))
  const lo = Math.floor(i), hi = Math.ceil(i)
  return s[lo] + (s[hi] - s[lo]) * (i - lo)
}

/** Parte (0–1) del interés de un cliente que cae en las categorías del alcance. PURA. */
export function scopeShare(profile: AffinityProfile | undefined, scope: Set<number>): number {
  if (!profile || !scope.size) return 0
  let all = 0, inScope = 0
  for (const [k, w] of Object.entries(profile.categories)) { all += w; if (scope.has(Number(k))) inScope += w }
  return all > 0 ? inScope / all : 0
}

/** Puntaje de una audiencia para el alcance. PURA. */
export function scoreAudience(members: string[], ctx: { profiles: Map<string, AffinityProfile>; stats: Map<string, CustomerStats>; scope: Set<number>; now: Date }): { score: number; affinityPct: number; activePct: number } {
  if (!members.length) return { score: 0, affinityPct: 0, activePct: 0 }
  const cutoff = ctx.now.getTime() - ACTIVE_DAYS * 86400_000
  let aff = 0, active = 0
  for (const id of members) {
    aff += scopeShare(ctx.profiles.get(id), ctx.scope)
    const last = ctx.stats.get(id)?.last_order_at
    if (last && new Date(last).getTime() >= cutoff) active++
  }
  const affinity = aff / members.length
  const activity = active / members.length
  const score = ctx.scope.size ? 0.7 * affinity + 0.3 * activity : activity
  return { score: Math.round(score * 100), affinityPct: Math.round(affinity * 100), activePct: Math.round(activity * 100) }
}

/** Segmentos por reglas propuestos a partir de la distribución real de compras. PURA. */
export function proposeRuleSegments(stats: CustomerStats[], now: Date): Array<{ key: string; name: string; rules: SegmentRules; reason: string }> {
  if (stats.length < MIN_SUGGESTED_SIZE) return []
  const round = (n: number) => { const m = n >= 1_000_000 ? 100_000 : n >= 100_000 ? 10_000 : n >= 10_000 ? 1_000 : 100; return Math.max(m, Math.round(n / m) * m) }
  const orders = stats.map((s) => s.orders)
  const totals = stats.map((s) => s.total)
  const minOrders = Math.max(2, Math.round(segmentPercentile(orders, 0.75)))
  const p75 = round(segmentPercentile(totals, 0.75))
  const p90 = round(segmentPercentile(totals, 0.9))
  const out = [
    { key: 'rules:recurrent-high', name: 'Recurrentes de alto ticket', rules: { min_orders: minOrders, min_total: p75, within_days: 180 }, reason: `${minOrders}+ compras y gasto desde ${p75} en los últimos 6 meses` },
    { key: 'rules:top', name: 'Mejores clientes', rules: { min_total: p90 }, reason: `Gasto acumulado desde ${p90} (10 % que más compra)` },
    { key: 'rules:recent', name: 'Compradores recientes', rules: { min_orders: 1, within_days: 45 }, reason: 'Compraron en los últimos 45 días' },
  ]
  // Evita propuestas que den exactamente la misma audiencia.
  const seen = new Set<string>()
  return out.filter((p) => {
    const sig = computeSegmentMembers(stats, p.rules, now).sort().join(',')
    if (seen.has(sig)) return false
    seen.add(sig)
    return true
  })
}

/** Clientes cuyo interés en las categorías del alcance es al menos `minShare`. PURA. */
export function affinityAudience(profiles: AffinityProfile[], scope: Set<number>, minShare = 0.3): string[] {
  if (!scope.size) return []
  return profiles.filter((p) => scopeShare(p, scope) >= minShare).map((p) => p.customerId)
}

/** Arma y ordena las sugerencias (máximo 6). PURA. */
export function buildSegmentSuggestions(input: {
  segments: Array<{ id: number; name: string; members: string[] }>
  stats: CustomerStats[]
  profiles: AffinityProfile[]
  scopeCategoryIds: number[]
  categoryNames: Map<number, string>
  now: Date
}): SegmentSuggestion[] {
  const scope = new Set(input.scopeCategoryIds)
  const ctx = { profiles: new Map(input.profiles.map((p) => [p.customerId, p])), stats: new Map(input.stats.map((s) => [s.customer_id, s])), scope, now: input.now }
  const out: SegmentSuggestion[] = []
  for (const s of input.segments) {
    if (s.members.length < MIN_SUGGESTED_SIZE) continue
    const sc = scoreAudience(s.members, ctx)
    out.push({ kind: 'existing', key: `existing:${s.id}`, name: s.name, size: s.members.length, ...sc, segmentId: s.id, reason: scope.size ? `${sc.affinityPct} % de su interés está en lo que incluye la campaña` : `${sc.activePct} % compró en los últimos 90 días` })
  }
  for (const p of proposeRuleSegments(input.stats, input.now)) {
    const members = computeSegmentMembers(input.stats, p.rules, input.now)
    if (members.length < MIN_SUGGESTED_SIZE) continue
    out.push({ kind: 'rules', key: p.key, name: p.name, size: members.length, ...scoreAudience(members, ctx), rules: p.rules, reason: p.reason })
  }
  if (scope.size) {
    const members = affinityAudience(input.profiles, scope)
    if (members.length >= MIN_SUGGESTED_SIZE) {
      const names = input.scopeCategoryIds.map((id) => input.categoryNames.get(id)).filter(Boolean).slice(0, 3) as string[]
      const label = names.length ? names.join(', ') : 'el alcance'
      out.push({ kind: 'affinity', key: 'affinity:scope', name: `Interesados en ${label}`.slice(0, 80), size: members.length, ...scoreAudience(members, ctx), categoryIds: input.scopeCategoryIds, reason: `Compran o miran sobre todo ${label}` })
    }
  }
  return out.sort((a, b) => b.score - a.score || b.size - a.size).slice(0, 6)
}

// ── Lectura y creación ───────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any

/** Categorías del alcance: las elegidas, sus subcategorías directas y las de los productos. */
export async function campaignScopeCategories(db: Db, tenantId: string, scope: { productIds: number[]; categoryIds: number[] }): Promise<number[]> {
  const ids = new Set(scope.categoryIds.filter((n) => Number.isInteger(n) && n > 0))
  if (scope.productIds.length) {
    const { data } = await t(db).from('products').select('category_id').eq('tenant_id', tenantId).in('id', scope.productIds.slice(0, 500))
    for (const p of (data ?? []) as Array<{ category_id: number | null }>) if (p.category_id) ids.add(p.category_id)
  }
  if (ids.size) {
    const { data, error } = await t(db).from('categories').select('id').eq('tenant_id', tenantId).in('parent_id', [...ids])
    if (!error) for (const c of (data ?? []) as Array<{ id: number }>) ids.add(c.id)
  }
  return [...ids]
}

async function loadInputs(db: Db, tenantId: string, scope: { productIds: number[]; categoryIds: number[] }) {
  const [scopeCategoryIds, { profiles, categoryNames }, { data: orders }] = await Promise.all([
    campaignScopeCategories(db, tenantId, scope),
    loadCustomerProfiles(db, tenantId),
    t(db).from('orders').select('customer_id, total, created_at, payment_status').eq('tenant_id', tenantId).not('customer_id', 'is', null).limit(20000),
  ])
  if (scopeCategoryIds.length) {
    const missing = scopeCategoryIds.filter((id) => !categoryNames.has(id))
    if (missing.length) {
      const { data } = await t(db).from('categories').select('id, name').in('id', missing)
      for (const c of (data ?? []) as Array<{ id: number; name: string }>) categoryNames.set(c.id, c.name)
    }
  }
  return { scopeCategoryIds, profiles, categoryNames, stats: aggregateCustomerStats((orders ?? []) as never) }
}

export async function suggestSegmentsForCampaign(db: Db, tenantId: string, scope: { productIds: number[]; categoryIds: number[] }, now: Date = new Date()): Promise<SegmentSuggestion[]> {
  const [inputs, segments, { data: members }] = await Promise.all([
    loadInputs(db, tenantId, scope),
    listSegments(db),
    t(db).from('customer_segment_members').select('segment_id, customer_id').eq('tenant_id', tenantId).limit(50000),
  ])
  const bySegment = new Map<number, string[]>()
  for (const m of (members ?? []) as Array<{ segment_id: number; customer_id: string }>) (bySegment.get(m.segment_id) ?? bySegment.set(m.segment_id, []).get(m.segment_id)!).push(m.customer_id)
  return buildSegmentSuggestions({ ...inputs, segments: segments.map((s) => ({ id: s.id, name: s.name, members: bySegment.get(s.id) ?? [] })), now })
}

/**
 * Crea el segmento de una propuesta CONFIRMADA por el comerciante. La audiencia
 * se recalcula en el servidor (no se confía en ids del cliente).
 */
export async function createSuggestedSegment(db: Db, tenantId: string, input: { key: string; name: string; scope: { productIds: number[]; categoryIds: number[] } }, now: Date = new Date()): Promise<{ id: number; size: number }> {
  const name = input.name.trim().slice(0, 80)
  if (!name) throw new Error('El nombre del segmento es obligatorio.')
  const inputs = await loadInputs(db, tenantId, input.scope)
  if (input.key.startsWith('rules:')) {
    const p = proposeRuleSegments(inputs.stats, now).find((x) => x.key === input.key)
    if (!p) throw new Error('La propuesta ya no aplica; vuelve a pedir sugerencias.')
    const seg = await createSegment({ name, type: 'rules', rules: p.rules }, db, tenantId)
    return { id: seg.id, size: await recalcSegment(seg.id, db, tenantId, now) }
  }
  if (input.key === 'affinity:scope') {
    const members = affinityAudience(inputs.profiles, new Set(inputs.scopeCategoryIds))
    if (members.length < MIN_SUGGESTED_SIZE) throw new Error('La propuesta ya no aplica; vuelve a pedir sugerencias.')
    const { data, error } = await t(db).from('customer_segments')
      .insert({ tenant_id: tenantId, name, type: 'cluster', rules: {}, traits: { source: 'campaign_scope', categoryIds: inputs.scopeCategoryIds } })
      .select('id').single()
    if (error) throw error
    const id = (data as { id: number }).id
    for (let i = 0; i < members.length; i += 500) await addSegmentMembers(id, members.slice(i, i + 500), db, tenantId)
    return { id, size: members.length }
  }
  throw new Error('Propuesta inválida.')
}
