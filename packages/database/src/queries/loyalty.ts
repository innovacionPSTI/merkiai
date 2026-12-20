/**
 * HU-167 · Programa de fidelización (puntos).
 *
 * Los puntos se ganan en la base (trigger `orders_loyalty`, migración e17/106) al
 * aprobarse el pago y se revierten al cancelar o reembolsar. El canje convierte
 * puntos en saldo a favor con la RPC atómica `redeem_loyalty_points`; ese saldo
 * lo aplica el checkout con su canje server-side (HU-148/298). Aquí: reglas
 * puras, lectura del libro, ajustes del panel y el canje.
 */
import type { Db } from '../client'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any

export interface LoyaltyProgram {
  enabled: boolean
  /** Monto (moneda base) que hay que pagar para ganar 1 punto. */
  spendPerPoint: number
  /** Valor (moneda base) de 1 punto al canjearlo como saldo a favor. */
  pointValue: number
  /** Mínimo de puntos por canje. */
  minRedeemPoints: number
}

export const DEFAULT_LOYALTY_PROGRAM: LoyaltyProgram = { enabled: false, spendPerPoint: 1000, pointValue: 10, minRedeemPoints: 100 }

export type LoyaltyReason = 'earn' | 'reversal' | 'redeem' | 'adjust'
export interface LoyaltyEntry { id: number; delta: number; reason: LoyaltyReason; order_id: number | null; note: string | null; created_at: string }

const int = (v: unknown, min: number, max: number): number | null => {
  const n = Number(v)
  return Number.isInteger(n) && n >= min && n <= max ? n : null
}

/** Valida las reglas que llegan del panel. PURA. */
export function normalizeLoyaltyProgram(input: Record<string, unknown>): { ok: true; value: LoyaltyProgram } | { ok: false; error: string } {
  const spendPerPoint = int(input.spendPerPoint, 1, 100_000_000)
  const pointValue = int(input.pointValue, 1, 100_000_000)
  const minRedeemPoints = int(input.minRedeemPoints, 1, 10_000_000)
  if (spendPerPoint === null) return { ok: false, error: 'El monto por punto debe ser un entero mayor que 0.' }
  if (pointValue === null) return { ok: false, error: 'El valor del punto debe ser un entero mayor que 0.' }
  if (minRedeemPoints === null) return { ok: false, error: 'El mínimo para canjear debe ser un entero mayor que 0.' }
  // Un programa que devuelve más de lo que se paga es casi seguro un error de digitación.
  if (pointValue > spendPerPoint) return { ok: false, error: 'El valor del punto no puede superar el monto que se paga para ganarlo.' }
  return { ok: true, value: { enabled: input.enabled === true, spendPerPoint, pointValue, minRedeemPoints } }
}

/** Puntos que gana un pago (misma regla que el trigger). PURA. */
export function pointsForAmount(paidWithoutShipping: number, program: Pick<LoyaltyProgram, 'spendPerPoint'>, fxRate?: number | null): number {
  const base = Math.max(0, paidWithoutShipping) / (fxRate && fxRate > 0 ? fxRate : 1)
  return Math.floor(base / program.spendPerPoint)
}

/** Saldo a favor que dan N puntos. PURA. */
export const pointsToCredit = (points: number, program: Pick<LoyaltyProgram, 'pointValue'>) => Math.max(0, Math.floor(points)) * program.pointValue

/** Tasa de retorno efectiva (p. ej. 0.01 = 1 %). PURA. */
export const loyaltyReturnRate = (p: Pick<LoyaltyProgram, 'spendPerPoint' | 'pointValue'>) => p.pointValue / p.spendPerPoint

/** ¿Se pueden canjear N puntos? PURA (el servidor vuelve a validar en la RPC). */
export function validateRedeem(points: number, balance: number, program: LoyaltyProgram): string | null {
  if (!program.enabled) return 'El programa de puntos no está activo.'
  if (!Number.isInteger(points) || points <= 0) return 'Indica una cantidad de puntos válida.'
  if (points < program.minRedeemPoints) return `El mínimo para canjear es ${program.minRedeemPoints} puntos.`
  if (points > balance) return 'No tienes puntos suficientes.'
  return null
}

const fromRow = (r: Record<string, unknown> | null | undefined): LoyaltyProgram => r ? {
  enabled: r.enabled === true,
  spendPerPoint: Number(r.spend_per_point) || DEFAULT_LOYALTY_PROGRAM.spendPerPoint,
  pointValue: Number(r.point_value) || DEFAULT_LOYALTY_PROGRAM.pointValue,
  minRedeemPoints: Number(r.min_redeem_points) || DEFAULT_LOYALTY_PROGRAM.minRedeemPoints,
} : { ...DEFAULT_LOYALTY_PROGRAM }

export async function getLoyaltyProgram(db: Db, tenantId: string): Promise<LoyaltyProgram> {
  const { data, error } = await t(db).from('loyalty_programs').select('enabled, spend_per_point, point_value, min_redeem_points').eq('tenant_id', tenantId).maybeSingle()
  if (error) return { ...DEFAULT_LOYALTY_PROGRAM }
  return fromRow(data)
}

export async function saveLoyaltyProgram(db: Db, tenantId: string, p: LoyaltyProgram): Promise<void> {
  const { error } = await t(db).from('loyalty_programs').upsert({
    tenant_id: tenantId, enabled: p.enabled, spend_per_point: p.spendPerPoint, point_value: p.pointValue,
    min_redeem_points: p.minRedeemPoints, updated_at: new Date().toISOString(),
  }, { onConflict: 'tenant_id' })
  if (error) throw new Error('No se pudo guardar el programa de puntos.')
}

export async function getLoyaltyBalance(db: Db, tenantId: string, customerId: string): Promise<number> {
  const { data } = await t(db).from('loyalty_ledger').select('delta').eq('tenant_id', tenantId).eq('customer_id', customerId)
  return ((data ?? []) as Array<{ delta: number }>).reduce((s, r) => s + Number(r.delta ?? 0), 0)
}

export async function listLoyaltyLedger(db: Db, tenantId: string, customerId: string, limit = 50): Promise<LoyaltyEntry[]> {
  const { data } = await t(db).from('loyalty_ledger').select('id, delta, reason, order_id, note, created_at')
    .eq('tenant_id', tenantId).eq('customer_id', customerId).order('created_at', { ascending: false }).limit(Math.min(Math.max(limit, 1), 200))
  return (data ?? []) as LoyaltyEntry[]
}

/** Ajuste manual del panel (+/−), con nota obligatoria. */
export async function adjustLoyaltyPoints(db: Db, tenantId: string, input: { customerId: string; delta: number; note: string; actor: string }): Promise<void> {
  const delta = Math.trunc(input.delta)
  const note = input.note.trim().slice(0, 200)
  if (!delta || Math.abs(delta) > 10_000_000) throw new Error('Indica una cantidad de puntos válida (positiva o negativa).')
  if (note.length < 3) throw new Error('Escribe el motivo del ajuste.')
  const { error } = await t(db).from('loyalty_ledger').insert({ tenant_id: tenantId, customer_id: input.customerId, delta, reason: 'adjust', note, created_by: input.actor })
  if (error) throw new Error('No se pudo registrar el ajuste.')
}

export type RedeemResult =
  | { ok: true; points: number; credit: number; duplicate?: boolean }
  | { ok: false; reason: 'disabled' | 'min' | 'balance' | 'idempotency' | 'error'; min?: number; balance?: number }

/** Canje atómico puntos → saldo a favor (RPC). Reintentos con la misma clave no duplican. */
export async function redeemLoyaltyPoints(db: Db, input: { tenantId: string; customerId: string; points: number; idempotencyKey: string }): Promise<RedeemResult> {
  const { data, error } = await t(db).rpc('redeem_loyalty_points', {
    p_tenant: input.tenantId, p_customer: input.customerId, p_points: Math.trunc(input.points), p_idempotency_key: input.idempotencyKey,
  })
  if (error || !data) return { ok: false, reason: 'error' }
  const r = data as Record<string, unknown>
  if (r.ok === true) return { ok: true, points: Number(r.points ?? 0), credit: Number(r.credit ?? 0), ...(r.duplicate ? { duplicate: true } : {}) }
  const reason = (['disabled', 'min', 'balance', 'idempotency'] as const).find((x) => x === r.reason) ?? 'error'
  return { ok: false, reason, ...(r.min != null ? { min: Number(r.min) } : {}), ...(r.balance != null ? { balance: Number(r.balance) } : {}) }
}

export interface LoyaltySummary {
  issued: number
  redeemed: number
  reversed: number
  adjusted: number
  outstanding: number
  /** Valor del saldo vivo si todo se canjeara (moneda base). */
  liability: number
  members: number
  top: Array<{ customerId: string; name: string | null; email: string | null; balance: number }>
}

/** Totales del programa a partir del libro. PURA. */
export function summarizeLoyalty(rows: Array<{ customer_id: string; delta: number; reason: LoyaltyReason }>, program: Pick<LoyaltyProgram, 'pointValue'>, topN = 20): Omit<LoyaltySummary, 'top'> & { topIds: Array<{ customerId: string; balance: number }> } {
  let issued = 0, redeemed = 0, reversed = 0, adjusted = 0
  const byCustomer = new Map<string, number>()
  for (const r of rows) {
    const d = Number(r.delta) || 0
    if (r.reason === 'earn') issued += d
    else if (r.reason === 'redeem') redeemed += -d
    else if (r.reason === 'reversal') reversed += -d
    else adjusted += d
    byCustomer.set(r.customer_id, (byCustomer.get(r.customer_id) ?? 0) + d)
  }
  const outstanding = issued - redeemed - reversed + adjusted
  const positive = [...byCustomer].filter(([, b]) => b > 0)
  return {
    issued, redeemed, reversed, adjusted, outstanding,
    liability: Math.max(0, positive.reduce((s, [, b]) => s + b, 0)) * program.pointValue,
    members: positive.length,
    topIds: positive.sort((a, b) => b[1] - a[1]).slice(0, topN).map(([customerId, balance]) => ({ customerId, balance })),
  }
}

export async function getLoyaltySummary(db: Db, tenantId: string, program: LoyaltyProgram): Promise<LoyaltySummary> {
  const { data } = await t(db).from('loyalty_ledger').select('customer_id, delta, reason').eq('tenant_id', tenantId).limit(100_000)
  const s = summarizeLoyalty((data ?? []) as Array<{ customer_id: string; delta: number; reason: LoyaltyReason }>, program)
  const ids = s.topIds.map((x) => x.customerId)
  const names = new Map<string, { name: string | null; email: string | null }>()
  if (ids.length) {
    const { data: cs } = await t(db).from('customers').select('id, name, email').eq('tenant_id', tenantId).in('id', ids)
    for (const c of (cs ?? []) as Array<{ id: string; name: string | null; email: string | null }>) names.set(c.id, { name: c.name, email: c.email })
  }
  const { topIds, ...rest } = s
  return { ...rest, top: topIds.map((x) => ({ ...x, name: names.get(x.customerId)?.name ?? null, email: names.get(x.customerId)?.email ?? null })) }
}

/** Busca un cliente de la tienda por correo (para ajustes manuales). */
export async function findLoyaltyCustomerByEmail(db: Db, tenantId: string, email: string): Promise<{ id: string; name: string | null; email: string } | null> {
  const e = email.trim().toLowerCase()
  if (!e) return null
  const { data } = await t(db).from('customers').select('id, name, email').eq('tenant_id', tenantId).ilike('email', e.replace(/[\\%_]/g, (c) => `\\${c}`)).maybeSingle()
  return (data as { id: string; name: string | null; email: string } | null) ?? null
}

/**
 * HU-197 · registra un movimiento de puntos ligado a un pedido (lo usa la caja).
 * Un duplicado (reintento, o el trigger ya lo registró) no es error: devuelve false.
 */
export async function recordLoyaltyEntry(db: Db, e: { tenantId: string; customerId: string | null; delta: number; reason: 'earn' | 'adjust'; orderId: number; note: string }): Promise<boolean> {
  const { error } = await t(db).from('loyalty_ledger').insert({ tenant_id: e.tenantId, customer_id: e.customerId, delta: e.delta, reason: e.reason, order_id: e.orderId, note: e.note })
  if (!error) return true
  if (String(error.message ?? '').includes('duplicate')) return false
  throw new Error(error.message)
}
