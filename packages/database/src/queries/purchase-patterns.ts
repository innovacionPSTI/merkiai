/**
 * HU-142 · Patrones de comportamiento de compra (pedidos + eventos HU-136).
 *
 * Todo AGREGADO (sin clientes individuales): productos comprados juntos, embudo
 * por producto (vistas → carrito → compra), días/horas de compra, tendencia
 * semanal y abandono de carrito por sesión. Funciones puras + un cargador.
 */
import type { Db } from '../client'
import { recommendationLift, type RecArm } from './recommendations'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any

export interface PatternOrder { created_at: string; status?: string | null; payment_status?: string | null; items?: Array<{ variant_id?: number; product_name?: string; qty?: number }> | null }
export interface PatternEvent { event: string; product_id: number | null; session_id: string; created_at: string; ref?: string | null }

export interface CoPurchase { a: number; b: number; nameA: string; nameB: string; orders: number; support: number; confidenceAB: number; lift: number }
export interface FunnelRow { productId: number; name: string; views: number; carts: number; purchases: number; viewToCart: number; cartToPurchase: number }
export interface PurchasePatterns {
  days: number
  orders: number
  coPurchases: CoPurchase[]
  funnel: FunnelRow[]
  byWeekday: number[]          // 0 = domingo
  byHour: number[]             // 0..23 (UTC)
  weekly: Array<{ week: string; orders: number }>
  cartSessions: number
  abandonedSessions: number
  abandonmentRate: number
  /** HU-140 AC-4 · A/B de recomendaciones: sesiones con clic y conversión por grupo. */
  recLift: Record<RecArm, { sessions: number; converted: number; rate: number }>
}

const paid = (o: PatternOrder) => o.status !== 'cancelled' && (o.payment_status == null || o.payment_status === 'approved')
const r2 = (n: number) => Math.round(n * 100) / 100

/** Pares de productos comprados en el mismo pedido (soporte, confianza y lift). PURO. */
export function coPurchasePairs(orders: Array<{ products: number[] }>, names: Map<number, string>, minOrders = 2, limit = 20): CoPurchase[] {
  const n = orders.length
  if (!n) return []
  const single = new Map<number, number>()
  const pair = new Map<string, number>()
  for (const o of orders) {
    const ps = [...new Set(o.products)].sort((x, y) => x - y)
    for (const p of ps) single.set(p, (single.get(p) ?? 0) + 1)
    for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
      const k = `${ps[i]}:${ps[j]}`
      pair.set(k, (pair.get(k) ?? 0) + 1)
    }
  }
  const out: CoPurchase[] = []
  for (const [k, c] of pair) {
    if (c < minOrders) continue
    const [a, b] = k.split(':').map(Number)
    const sa = single.get(a)!, sb = single.get(b)!
    out.push({ a, b, nameA: names.get(a) ?? `#${a}`, nameB: names.get(b) ?? `#${b}`, orders: c, support: r2(c / n), confidenceAB: r2(c / sa), lift: r2((c / n) / ((sa / n) * (sb / n))) })
  }
  return out.sort((x, y) => y.orders - x.orders || y.lift - x.lift).slice(0, limit)
}

/** Embudo por producto desde los eventos. PURO. */
export function productFunnel(events: PatternEvent[], names: Map<number, string>, limit = 20): FunnelRow[] {
  const m = new Map<number, { views: number; carts: number; purchases: number }>()
  for (const e of events) {
    if (!e.product_id) continue
    const r = m.get(e.product_id) ?? { views: 0, carts: 0, purchases: 0 }
    if (e.event === 'view') r.views++
    else if (e.event === 'add_to_cart') r.carts++
    else if (e.event === 'purchase') r.purchases++
    m.set(e.product_id, r)
  }
  return [...m].map(([productId, r]) => ({
    productId, name: names.get(productId) ?? `#${productId}`, ...r,
    viewToCart: r.views ? r2(r.carts / r.views) : 0, cartToPurchase: r.carts ? r2(r.purchases / r.carts) : 0,
  })).sort((a, b) => b.views - a.views || b.purchases - a.purchases).slice(0, limit)
}

/** Sesiones con carrito y sin compra. PURO. */
export function cartAbandonment(events: PatternEvent[]): { cartSessions: number; abandonedSessions: number; rate: number } {
  const carts = new Set<string>(), bought = new Set<string>()
  for (const e of events) {
    if (e.event === 'add_to_cart') carts.add(e.session_id)
    if (e.event === 'purchase') bought.add(e.session_id)
  }
  const abandoned = [...carts].filter((s) => !bought.has(s)).length
  return { cartSessions: carts.size, abandonedSessions: abandoned, rate: carts.size ? r2(abandoned / carts.size) : 0 }
}

function isoWeek(d: Date): string {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
  const day = x.getUTCDay() || 7
  x.setUTCDate(x.getUTCDate() + 4 - day)
  const y0 = new Date(Date.UTC(x.getUTCFullYear(), 0, 1))
  return `${x.getUTCFullYear()}-W${String(Math.ceil(((x.getTime() - y0.getTime()) / 86400000 + 1) / 7)).padStart(2, '0')}`
}

/** Patrones completos a partir de pedidos y eventos ya cargados. PURO. */
export function computePurchasePatterns(input: { orders: PatternOrder[]; events: PatternEvent[]; productOfVariant: Map<number, number>; names: Map<number, string>; days: number }): PurchasePatterns {
  const orders = input.orders.filter(paid)
  const byWeekday = Array(7).fill(0), byHour = Array(24).fill(0)
  const weekly = new Map<string, number>()
  const baskets: Array<{ products: number[] }> = []
  const names = new Map(input.names)
  for (const o of orders) {
    const d = new Date(o.created_at)
    byWeekday[d.getUTCDay()]++; byHour[d.getUTCHours()]++
    const w = isoWeek(d); weekly.set(w, (weekly.get(w) ?? 0) + 1)
    const products: number[] = []
    for (const it of o.items ?? []) {
      const p = it.variant_id ? input.productOfVariant.get(it.variant_id) : undefined
      if (p) { products.push(p); if (!names.has(p) && it.product_name) names.set(p, it.product_name) }
    }
    baskets.push({ products })
  }
  const ab = cartAbandonment(input.events)
  return {
    days: input.days, orders: orders.length,
    coPurchases: coPurchasePairs(baskets, names),
    funnel: productFunnel(input.events, names),
    byWeekday, byHour,
    weekly: [...weekly].sort(([a], [b]) => a.localeCompare(b)).map(([week, n]) => ({ week, orders: n })),
    cartSessions: ab.cartSessions, abandonedSessions: ab.abandonedSessions, abandonmentRate: ab.rate,
    recLift: recommendationLift(input.events),
  }
}

/** Carga pedidos y eventos del período y calcula los patrones (RLS por tienda). */
export async function getPurchasePatterns(db: Db, tenantId: string, days = 90, now = new Date()): Promise<PurchasePatterns> {
  const since = new Date(now.getTime() - days * 86400000).toISOString()
  const [{ data: orders }, { data: events }] = await Promise.all([
    t(db).from('orders').select('created_at, status, payment_status, items').eq('tenant_id', tenantId).gte('created_at', since).order('created_at', { ascending: true }).limit(5000),
    t(db).from('behavior_events').select('event, product_id, session_id, created_at, ref').eq('tenant_id', tenantId).gte('created_at', since).limit(50000),
  ]).then((rs) => rs.map((r) => (r?.error ? { data: [] } : r)))
  const variantIds = [...new Set(((orders ?? []) as PatternOrder[]).flatMap((o) => (o.items ?? []).map((i) => i.variant_id).filter(Boolean) as number[]))]
  const productOfVariant = new Map<number, number>()
  for (let i = 0; i < variantIds.length; i += 500) {
    const { data } = await t(db).from('product_variants').select('id, product_id').in('id', variantIds.slice(i, i + 500))
    for (const v of (data ?? []) as Array<{ id: number; product_id: number }>) productOfVariant.set(v.id, v.product_id)
  }
  const productIds = [...new Set([...productOfVariant.values(), ...((events ?? []) as PatternEvent[]).map((e) => e.product_id).filter(Boolean) as number[]])]
  const names = new Map<number, string>()
  for (let i = 0; i < productIds.length; i += 500) {
    const { data } = await t(db).from('products').select('id, name').in('id', productIds.slice(i, i + 500))
    for (const p of (data ?? []) as Array<{ id: number; name: string }>) names.set(p.id, p.name)
  }
  return computePurchasePatterns({ orders: (orders ?? []) as PatternOrder[], events: (events ?? []) as PatternEvent[], productOfVariant, names, days })
}

/** CSV de los patrones (compatible con los reportes de HU-116). PURO. */
export function patternsToCsv(p: PurchasePatterns): string {
  const esc = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
  const rows: unknown[][] = [['seccion', 'a', 'b', 'valor1', 'valor2', 'valor3', 'valor4']]
  for (const c of p.coPurchases) rows.push(['comprados_juntos', c.nameA, c.nameB, c.orders, c.support, c.confidenceAB, c.lift])
  for (const f of p.funnel) rows.push(['embudo', f.name, '', f.views, f.carts, f.purchases, f.viewToCart])
  p.byWeekday.forEach((n, i) => rows.push(['dia_semana', i, '', n, '', '', '']))
  p.byHour.forEach((n, i) => rows.push(['hora_utc', i, '', n, '', '', '']))
  for (const w of p.weekly) rows.push(['semana', w.week, '', w.orders, '', '', ''])
  rows.push(['abandono_carrito', '', '', p.cartSessions, p.abandonedSessions, p.abandonmentRate, ''])
  for (const a of ['personal', 'popular'] as const) rows.push(['recomendaciones_ab', a, '', p.recLift[a].sessions, p.recLift[a].converted, p.recLift[a].rate, ''])
  return rows.map((r) => r.map(esc).join(',')).join('\n')
}
