/**
 * HU-145 · Detección de fraude y anomalías en pedidos (reglas explicables).
 *
 * Cada regla aporta un peso y un motivo legible (AC-2). El puntaje se calcula con
 * datos que el pedido ya trae y conteos agregados de pedidos recientes de la
 * tienda (AC-5: sin datos nuevos, sin eventos de navegación). Nunca cancela ni
 * bloquea (AC-4): marca para revisión; el operador decide (AC-3, auditado).
 */
import type { Db } from '../client'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any

export type RiskLevel = 'low' | 'medium' | 'high'
export type RiskRule =
  | 'amount_outlier' | 'first_order_high_value' | 'email_velocity' | 'rejected_payments'
  | 'shared_address' | 'disposable_email' | 'bulk_quantity' | 'stored_value_heavy' | 'name_email_mismatch_pattern'
export interface RiskSignal { rule: RiskRule; weight: number; detail: string }
export interface RiskAssessment { score: number; level: RiskLevel; signals: RiskSignal[] }

export interface RiskOrder {
  id: number
  created_at: string
  customer_email: string
  customer_phone?: string | null
  shipping_addr?: unknown
  items?: Array<{ qty?: number }> | null
  subtotal?: number | null
  total: number
  payment_status?: string | null
  gift_card_amount?: number | null
  store_credit_amount?: number | null
}

/** Contexto agregado de la tienda (pedidos de los últimos 30 días). */
export interface RiskContext {
  medianTotal: number
  /** Pedidos por correo (normalizado) en las últimas 24 h antes del pedido. */
  ordersByEmail24h: (email: string, at: number) => number
  rejectedByEmail24h: (email: string, at: number) => number
  approvedBefore: (email: string, at: number) => number
  emailsByAddress7d: (addrKey: string, at: number) => number
}

const DISPOSABLE = new Set(['mailinator.com', 'guerrillamail.com', '10minutemail.com', 'tempmail.com', 'temp-mail.org', 'yopmail.com', 'trashmail.com', 'sharklasers.com', 'getnada.com', 'dispostable.com', 'maildrop.cc', 'fakeinbox.com'])

export const normEmail = (e: string) => (e ?? '').trim().toLowerCase()
/** Clave de dirección normalizada (sin acentos ni signos); '' si no hay dirección. PURO. */
export function addressKey(addr: unknown): string {
  if (!addr || typeof addr !== 'object') return ''
  const a = addr as Record<string, unknown>
  const parts = [a.address ?? a.line1 ?? a.street, a.city, a.state ?? a.department, a.zip ?? a.postal_code]
    .map((v) => (typeof v === 'string' ? v : '')).join(' ')
  return parts.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}

const levelOf = (score: number): RiskLevel => (score >= 60 ? 'high' : score >= 30 ? 'medium' : 'low')

/** Evalúa un pedido. PURO. */
export function assessOrderRisk(o: RiskOrder, ctx: RiskContext): RiskAssessment {
  const at = Date.parse(o.created_at)
  const email = normEmail(o.customer_email)
  const signals: RiskSignal[] = []
  const ratio = ctx.medianTotal > 0 ? o.total / ctx.medianTotal : 0
  if (ratio >= 10) signals.push({ rule: 'amount_outlier', weight: 35, detail: `Monto ${Math.round(ratio)}× la mediana de la tienda` })
  else if (ratio >= 5) signals.push({ rule: 'amount_outlier', weight: 25, detail: `Monto ${Math.round(ratio)}× la mediana de la tienda` })
  if (ctx.approvedBefore(email, at) === 0 && ratio >= 3) signals.push({ rule: 'first_order_high_value', weight: 15, detail: 'Primer pedido del cliente con monto alto' })
  const n24 = ctx.ordersByEmail24h(email, at)
  if (n24 >= 3) signals.push({ rule: 'email_velocity', weight: 20, detail: `${n24} pedidos del mismo correo en 24 h` })
  const rej = ctx.rejectedByEmail24h(email, at)
  if (rej >= 2) signals.push({ rule: 'rejected_payments', weight: 25, detail: `${rej} pagos rechazados del mismo correo en 24 h` })
  const ak = addressKey(o.shipping_addr)
  const emails = ak ? ctx.emailsByAddress7d(ak, at) : 0
  if (emails >= 3) signals.push({ rule: 'shared_address', weight: 20, detail: `${emails} correos distintos con la misma dirección en 7 días` })
  const domain = email.split('@')[1] ?? ''
  if (DISPOSABLE.has(domain)) signals.push({ rule: 'disposable_email', weight: 15, detail: 'Correo de un servicio temporal' })
  const units = (o.items ?? []).reduce((s, i) => s + (Number(i.qty) || 0), 0)
  const maxLine = Math.max(0, ...(o.items ?? []).map((i) => Number(i.qty) || 0))
  if (maxLine >= 20 || units >= 50) signals.push({ rule: 'bulk_quantity', weight: 10, detail: `Cantidad inusual (${units} unidades)` })
  const stored = (Number(o.gift_card_amount) || 0) + (Number(o.store_credit_amount) || 0)
  const base = Number(o.subtotal ?? o.total) || 0
  if (base > 0 && stored / base >= 0.8 && ctx.approvedBefore(email, at) === 0) signals.push({ rule: 'stored_value_heavy', weight: 10, detail: 'Pagado casi todo con tarjeta de regalo o saldo, cliente nuevo' })
  if (/^[a-z]{1,3}\d{5,}@/.test(email) || /\d{8,}@/.test(email)) signals.push({ rule: 'name_email_mismatch_pattern', weight: 5, detail: 'Correo con patrón generado automáticamente' })
  const score = Math.min(100, signals.reduce((s, x) => s + x.weight, 0))
  return { score, level: levelOf(score), signals }
}

/** Construye el contexto a partir de los pedidos recientes. PURO. */
export function buildRiskContext(recent: RiskOrder[]): RiskContext {
  const totals = recent.filter((o) => o.payment_status === 'approved').map((o) => Number(o.total) || 0).sort((a, b) => a - b)
  const medianTotal = totals.length ? totals[Math.floor(totals.length / 2)] : 0
  const rows = recent.map((o) => ({ at: Date.parse(o.created_at), email: normEmail(o.customer_email), status: o.payment_status, addr: addressKey(o.shipping_addr) }))
  const H = 3600_000
  return {
    medianTotal,
    ordersByEmail24h: (email, at) => rows.filter((r) => r.email === email && r.at <= at && at - r.at <= 24 * H).length,
    rejectedByEmail24h: (email, at) => rows.filter((r) => r.email === email && r.status === 'rejected' && r.at <= at && at - r.at <= 24 * H).length,
    approvedBefore: (email, at) => rows.filter((r) => r.email === email && r.status === 'approved' && r.at < at).length,
    emailsByAddress7d: (key, at) => new Set(rows.filter((r) => r.addr === key && r.at <= at && at - r.at <= 7 * 24 * H).map((r) => r.email)).size,
  }
}

export interface OrderRiskRow { order_id: number; score: number; level: RiskLevel; signals: RiskSignal[]; review_status: 'none' | 'pending' | 'legit' | 'hold'; reviewed_by: string | null; reviewed_at: string | null }

/**
 * Calcula y guarda el riesgo de los pedidos indicados que aún no lo tengan
 * (o de todos si `force`). Medio o alto → `pending` de revisión. Nunca lanza.
 */
export async function ensureOrderRisk(db: Db, tenantId: string, orderIds: number[], opts: { force?: boolean } = {}): Promise<Map<number, OrderRiskRow>> {
  const out = new Map<number, OrderRiskRow>()
  const ids = [...new Set(orderIds)].filter((n) => Number.isInteger(n)).slice(0, 200)
  if (!ids.length) return out
  try {
    const { data: existing } = await t(db).from('order_risk').select('order_id, score, level, signals, review_status, reviewed_by, reviewed_at').eq('tenant_id', tenantId).in('order_id', ids)
    for (const r of (existing ?? []) as OrderRiskRow[]) out.set(r.order_id, r)
    const missing = opts.force ? ids : ids.filter((id) => !out.has(id))
    if (!missing.length) return out
    const since = new Date(Date.now() - 31 * 86400000).toISOString()
    const cols = 'id, created_at, customer_email, customer_phone, shipping_addr, items, subtotal, total, payment_status, gift_card_amount, store_credit_amount'
    const [{ data: recent }, { data: targets }] = await Promise.all([
      t(db).from('orders').select(cols).eq('tenant_id', tenantId).gte('created_at', since).limit(5000),
      t(db).from('orders').select(cols).eq('tenant_id', tenantId).in('id', missing),
    ])
    const ctx = buildRiskContext((recent ?? []) as RiskOrder[])
    const rows = ((targets ?? []) as RiskOrder[]).map((o) => {
      const a = assessOrderRisk(o, ctx)
      const prev = out.get(o.id)
      const review = prev && prev.review_status !== 'none' && prev.review_status !== 'pending' ? prev.review_status : a.level === 'low' ? 'none' : 'pending'
      return { tenant_id: tenantId, order_id: o.id, score: a.score, level: a.level, signals: a.signals, review_status: review, computed_at: new Date().toISOString() }
    })
    if (rows.length) await t(db).from('order_risk').upsert(rows, { onConflict: 'tenant_id,order_id' })
    for (const r of rows) out.set(r.order_id, { order_id: r.order_id, score: r.score, level: r.level, signals: r.signals, review_status: r.review_status as OrderRiskRow['review_status'], reviewed_by: out.get(r.order_id)?.reviewed_by ?? null, reviewed_at: out.get(r.order_id)?.reviewed_at ?? null })
  } catch { /* sin migración o error: el listado sigue sin señal */ }
  return out
}

/** Decisión del operador (AC-3). */
export async function setOrderRiskReview(db: Db, tenantId: string, orderId: number, status: 'legit' | 'hold' | 'pending', reviewer: string): Promise<void> {
  const { error } = await t(db).from('order_risk').update({ review_status: status, reviewed_by: reviewer, reviewed_at: new Date().toISOString() }).eq('tenant_id', tenantId).eq('order_id', orderId)
  if (error) throw new Error('No se pudo guardar la revisión')
}
