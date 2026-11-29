/**
 * E15 · HU-155 · Core Web Vitals reales (RUM).
 *
 * El navegador envía cada métrica (LCP, INP, CLS, FCP, TTFB) de la página; aquí
 * se valida, se normaliza la ruta (sin slugs/ids → agrupa por plantilla y no
 * guarda datos personales), se guarda y se resume: p75 por ruta y métrica
 * frente al presupuesto (umbrales de Google), ordenando primero las peores.
 */
import type { Db } from '../client'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any

export type VitalMetric = 'LCP' | 'INP' | 'CLS' | 'FCP' | 'TTFB'
export type VitalRating = 'good' | 'needs-improvement' | 'poor'
export const VITAL_METRICS: VitalMetric[] = ['LCP', 'INP', 'CLS', 'FCP', 'TTFB']
/** Las tres que cuentan para el presupuesto (Core Web Vitals). */
export const CORE_VITALS: VitalMetric[] = ['LCP', 'INP', 'CLS']

/** Umbrales de Google (good ≤ a; poor > b). LCP/INP/FCP/TTFB en ms; CLS sin unidad. */
export const VITAL_BUDGET: Record<VitalMetric, { good: number; poor: number }> = {
  LCP: { good: 2500, poor: 4000 },
  INP: { good: 200, poor: 500 },
  CLS: { good: 0.1, poor: 0.25 },
  FCP: { good: 1800, poor: 3000 },
  TTFB: { good: 800, poor: 1800 },
}
const MAX_VALUE: Record<VitalMetric, number> = { LCP: 60_000, INP: 30_000, CLS: 10, FCP: 60_000, TTFB: 60_000 }
export const VITALS_RETENTION_DAYS = 30

export interface VitalSample { route: string; metric: VitalMetric; value: number; rating: VitalRating; device: 'mobile' | 'desktop' }

// ── Puras ─────────────────────────────────────────────────────────────────────

/** Clasifica un valor contra el presupuesto. PURO. */
export function rateVital(metric: VitalMetric, value: number): VitalRating {
  const b = VITAL_BUDGET[metric]
  return value <= b.good ? 'good' : value <= b.poor ? 'needs-improvement' : 'poor'
}

/** Prefijos con un identificador detrás (producto, categoría, blog, pedido…). */
const DYNAMIC_PREFIXES = new Set(['producto', 'productos', 'product', 'products', 'categoria', 'categorias', 'category', 'blog', 'p', 'pedido', 'pedidos', 'orders', 'coleccion', 'colecciones', 'c'])
const LOCALE_RE = /^[a-z]{2}(-[A-Za-z]{2})?$/

/**
 * Ruta normalizada para agrupar (y sin datos personales). PURO.
 * "/es/producto/cafe-x?utm=1" → "/producto/[slug]"; ids numéricos/uuid → "[id]";
 * cuentas y pedidos colapsan a su sección.
 */
export function normalizeVitalRoute(pathname: string): string {
  const path = String(pathname || '/').split(/[?#]/)[0]
  const segs = path.split('/').filter(Boolean).slice(0, 6)
  if (segs.length && LOCALE_RE.test(segs[0]) && segs.length >= 1 && segs[0].length <= 5) segs.shift()
  const out: string[] = []
  for (let i = 0; i < segs.length; i++) {
    const s = decodeURIComponent(segs[i]).toLowerCase()
    if (/^\d+$/.test(s) || /^[0-9a-f-]{20,}$/.test(s)) { out.push('[id]'); continue }
    if (i > 0 && DYNAMIC_PREFIXES.has(out[i - 1])) { out.push('[slug]'); break }
    out.push(s.replace(/[^a-z0-9-]/g, '').slice(0, 40) || '[x]')
  }
  if (out[0] === 'cuenta' || out[0] === 'account') return `/${out[0]}`
  return '/' + out.join('/')
}

/** Valida y normaliza una muestra del navegador (null si no sirve). PURO. */
export function sanitizeVital(raw: unknown): VitalSample | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  const metric = String(o.name ?? o.metric ?? '').toUpperCase() as VitalMetric
  if (!VITAL_METRICS.includes(metric)) return null
  const value = Number(o.value)
  if (!Number.isFinite(value) || value < 0 || value > MAX_VALUE[metric]) return null
  const device = o.device === 'mobile' ? 'mobile' : 'desktop'
  return { route: normalizeVitalRoute(String(o.route ?? o.path ?? '/')), metric, value: Math.round(value * 1000) / 1000, rating: rateVital(metric, value), device }
}

/** Percentil (interpolado) de una lista. PURO. */
export function percentile(values: number[], p: number): number {
  if (!values.length) return 0
  const s = [...values].sort((a, b) => a - b)
  const idx = (s.length - 1) * p
  const lo = Math.floor(idx), hi = Math.ceil(idx)
  return s[lo] + (s[hi] - s[lo]) * (idx - lo)
}

export interface RouteVitals {
  route: string
  samples: number
  metrics: Partial<Record<VitalMetric, { p75: number; rating: VitalRating; count: number }>>
  /** Peor clasificación entre LCP/INP/CLS con muestras suficientes. */
  worst: VitalRating | 'insufficient'
}

const RATING_ORDER: Record<VitalRating | 'insufficient', number> = { poor: 3, 'needs-improvement': 2, good: 1, insufficient: 0 }

/**
 * Resumen por ruta (p75 por métrica, como Google). PURO.
 * Solo se clasifica una métrica con al menos `minSamples` muestras.
 * Orden: peor primero y, a igualdad, la de más tráfico.
 */
export function summarizeVitals(rows: Array<Pick<VitalSample, 'route' | 'metric' | 'value'>>, minSamples = 5): RouteVitals[] {
  const byRoute = new Map<string, Map<VitalMetric, number[]>>()
  for (const r of rows) {
    const m = byRoute.get(r.route) ?? new Map<VitalMetric, number[]>()
    const list = m.get(r.metric) ?? []
    list.push(Number(r.value))
    m.set(r.metric, list)
    byRoute.set(r.route, m)
  }
  const out: RouteVitals[] = []
  for (const [route, m] of byRoute) {
    const metrics: RouteVitals['metrics'] = {}
    let worst: RouteVitals['worst'] = 'insufficient'
    let samples = 0
    for (const [metric, vals] of m) {
      samples = Math.max(samples, vals.length)
      const p75 = Math.round(percentile(vals, 0.75) * 1000) / 1000
      const rating = rateVital(metric, p75)
      metrics[metric] = { p75, rating, count: vals.length }
      if (CORE_VITALS.includes(metric) && vals.length >= minSamples && RATING_ORDER[rating] > RATING_ORDER[worst]) worst = rating
    }
    out.push({ route, samples, metrics, worst })
  }
  return out.sort((a, b) => RATING_ORDER[b.worst] - RATING_ORDER[a.worst] || b.samples - a.samples)
}

/** ¿Se rompe el presupuesto? Rutas con alguna Core Web Vital "poor" (con muestras). PURO. */
export function budgetBreaches(summary: RouteVitals[]): RouteVitals[] {
  return summary.filter((r) => r.worst === 'poor')
}

// ── Datos ─────────────────────────────────────────────────────────────────────

/** Guarda un lote de muestras (máx. 10 por envío). Poda ocasional de lo viejo. */
export async function recordWebVitals(db: Db, tenantId: string, samples: VitalSample[], opts: { pruneChance?: number; now?: Date } = {}): Promise<number> {
  const rows = samples.slice(0, 10).map((s) => ({ tenant_id: tenantId, ...s }))
  if (!rows.length) return 0
  const { error } = await t(db).from('web_vitals').insert(rows)
  if (error) return 0 // sin migración e17/89 o fallo: la métrica se descarta en silencio
  if (Math.random() < (opts.pruneChance ?? 0.01)) {
    const before = new Date((opts.now ?? new Date()).getTime() - VITALS_RETENTION_DAYS * 86_400_000).toISOString()
    await t(db).from('web_vitals').delete().lt('created_at', before)
  }
  return rows.length
}

/** Resumen de los últimos `days` días (por dispositivo opcional). */
export async function getVitalsSummary(db: Db, opts: { days?: number; device?: 'mobile' | 'desktop'; now?: Date } = {}): Promise<{ supported: boolean; summary: RouteVitals[]; total: number }> {
  const since = new Date((opts.now ?? new Date()).getTime() - (opts.days ?? 7) * 86_400_000).toISOString()
  let q = t(db).from('web_vitals').select('route, metric, value').gte('created_at', since).order('created_at', { ascending: false }).limit(20000)
  if (opts.device) q = q.eq('device', opts.device)
  const { data, error } = await q
  if (error) return { supported: false, summary: [], total: 0 }
  const rows = (data ?? []) as Array<{ route: string; metric: VitalMetric; value: number }>
  return { supported: true, summary: summarizeVitals(rows), total: rows.length }
}
