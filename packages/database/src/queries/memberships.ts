/**
 * E20 · HU-311/312/313/314 · Membresías, matrículas y cobros recurrentes.
 *
 * - Plan: monto + periodicidad + cuotas (null = indefinida) + prueba + política.
 * - Membresía: su estado lo mueven los EVENTOS de cobro (`transitionMembership`),
 *   nunca una edición libre (las acciones del panel son eventos auditados).
 * - Cobro por enlace ('link'): Merkiai crea cada cuota y la cobra por redirección
 *   con la pasarela activa (referencia `MEM-<cuota>-<ts>`; el webhook la aplica).
 * - Suscripción ('subscription'): la pasarela cobra sola (Mercado Pago); los
 *   webhooks registran cada cobro con `recordSubscriptionPayment`.
 * - Cobranza (dunning): `planBillingActions` (PURO) decide qué cuotas crear, a
 *   quién recordar, a quién suspender y qué membresías terminan.
 */
import { createHmac, timingSafeEqual } from 'node:crypto'
import type { Db } from '../client'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>

export type IntervalUnit = 'week' | 'month' | 'year'
export type MembershipCollection = 'link' | 'subscription'
export type SelfCancel = 'end_of_period' | 'immediate' | 'none'
export type MembershipStatus = 'pending' | 'trialing' | 'active' | 'past_due' | 'suspended' | 'ended'
export type ChargeStatus = 'pending' | 'paid' | 'failed' | 'canceled'

export interface MembershipPlan {
  id: number; slug: string; name: string; description: string | null
  amount: number; currency: string; intervalUnit: IntervalUnit; intervalCount: number
  installments: number | null; trialDays: number; collection: MembershipCollection
  maxRetries: number; graceDays: number; selfCancel: SelfCancel; active: boolean
}

export interface Membership {
  id: number; planId: number; customerEmail: string; customerName: string | null; customerId: string | null
  status: MembershipStatus; collection: MembershipCollection
  startedAt: string | null; currentPeriodStart: string | null; currentPeriodEnd: string | null
  cyclesPaid: number; cancelAtPeriodEnd: boolean; endedAt: string | null
  provider: string | null; providerRef: string | null; createdAt: string
}

export interface MembershipCharge {
  id: number; membershipId: number; cycle: number; amount: number; currency: string; status: ChargeStatus
  dueAt: string; paidAt: string | null; attempts: number; nextAttemptAt: string | null; lastNotifiedAt: string | null
  provider: string | null; providerRef: string | null
}

const toPlan = (r: Row): MembershipPlan => ({
  id: Number(r.id), slug: r.slug, name: r.name, description: r.description ?? null,
  amount: Number(r.amount), currency: r.currency ?? 'COP', intervalUnit: r.interval_unit, intervalCount: Number(r.interval_count ?? 1),
  installments: r.installments == null ? null : Number(r.installments), trialDays: Number(r.trial_days ?? 0),
  collection: r.collection ?? 'link', maxRetries: Number(r.max_retries ?? 3), graceDays: Number(r.grace_days ?? 5),
  selfCancel: r.self_cancel ?? 'end_of_period', active: r.active !== false,
})
const toMembership = (r: Row): Membership => ({
  id: Number(r.id), planId: Number(r.plan_id), customerEmail: r.customer_email, customerName: r.customer_name ?? null, customerId: r.customer_id ?? null,
  status: r.status, collection: r.collection ?? 'link', startedAt: r.started_at ?? null, currentPeriodStart: r.current_period_start ?? null,
  currentPeriodEnd: r.current_period_end ?? null, cyclesPaid: Number(r.cycles_paid ?? 0), cancelAtPeriodEnd: !!r.cancel_at_period_end,
  endedAt: r.ended_at ?? null, provider: r.provider ?? null, providerRef: r.provider_ref ?? null, createdAt: r.created_at,
})
const toCharge = (r: Row): MembershipCharge => ({
  id: Number(r.id), membershipId: Number(r.membership_id), cycle: Number(r.cycle), amount: Number(r.amount), currency: r.currency ?? 'COP',
  status: r.status, dueAt: r.due_at, paidAt: r.paid_at ?? null, attempts: Number(r.attempts ?? 0), nextAttemptAt: r.next_attempt_at ?? null,
  lastNotifiedAt: r.last_notified_at ?? null, provider: r.provider ?? null, providerRef: r.provider_ref ?? null,
})

// ── Lógica pura ───────────────────────────────────────────────────────────────

/** Suma la periodicidad a una fecha (mes/año conservan el día; si no existe, último día del mes). PURO. */
export function addInterval(from: Date, unit: IntervalUnit, count = 1): Date {
  const d = new Date(from.getTime())
  if (unit === 'week') { d.setUTCDate(d.getUTCDate() + 7 * count); return d }
  const months = unit === 'year' ? 12 * count : count
  const day = d.getUTCDate()
  d.setUTCDate(1)
  d.setUTCMonth(d.getUTCMonth() + months)
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()
  d.setUTCDate(Math.min(day, last))
  return d
}

export type MembershipEvent =
  | 'trial_started' | 'payment_succeeded' | 'payment_failed' | 'retries_exhausted'
  | 'canceled' | 'period_ended' | 'admin_suspend' | 'admin_reactivate'

const TRANSITIONS: Record<MembershipEvent, Partial<Record<MembershipStatus, MembershipStatus>>> = {
  trial_started:     { pending: 'trialing' },
  payment_succeeded: { pending: 'active', trialing: 'active', active: 'active', past_due: 'active', suspended: 'active' },
  payment_failed:    { trialing: 'past_due', active: 'past_due', past_due: 'past_due' },
  retries_exhausted: { past_due: 'suspended' },
  canceled:          { pending: 'ended', trialing: 'ended', active: 'ended', past_due: 'ended', suspended: 'ended' },
  period_ended:      { trialing: 'ended', active: 'ended', past_due: 'ended', suspended: 'ended' },
  admin_suspend:     { trialing: 'suspended', active: 'suspended', past_due: 'suspended' },
  admin_reactivate:  { past_due: 'active', suspended: 'active' },
}

/** Estado siguiente o null si el evento no aplica en ese estado. PURO. */
export function transitionMembership(status: MembershipStatus, event: MembershipEvent): MembershipStatus | null {
  return TRANSITIONS[event][status] ?? null
}

/** Nueva vigencia al pagar una cuota: pagar antes extiende desde el fin actual; pagar tarde arranca hoy. PURO. */
export function nextPeriod(plan: Pick<MembershipPlan, 'intervalUnit' | 'intervalCount'>, currentPeriodEnd: string | null, now = new Date()): { start: Date; end: Date } {
  const cpe = currentPeriodEnd ? new Date(currentPeriodEnd) : null
  const start = cpe && cpe.getTime() > now.getTime() ? cpe : now
  return { start, end: addInterval(start, plan.intervalUnit, plan.intervalCount) }
}

/** ¿Ya se pagaron todas las cuotas del plan? PURO. */
export const installmentsDone = (plan: Pick<MembershipPlan, 'installments'>, cyclesPaid: number) =>
  plan.installments != null && cyclesPaid >= plan.installments

/** Texto de la periodicidad («mensual», «cada 2 semanas», «anual · 6 cuotas»). PURO. */
export function describeInterval(plan: Pick<MembershipPlan, 'intervalUnit' | 'intervalCount' | 'installments'>): string {
  const one: Record<IntervalUnit, string> = { week: 'semanal', month: 'mensual', year: 'anual' }
  const many: Record<IntervalUnit, string> = { week: 'semanas', month: 'meses', year: 'años' }
  const base = plan.intervalCount === 1 ? one[plan.intervalUnit] : `cada ${plan.intervalCount} ${many[plan.intervalUnit]}`
  return plan.installments ? `${base} · ${plan.installments} ${plan.installments === 1 ? 'cuota' : 'cuotas'}` : base
}

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** Valida/normaliza un plan del panel. PURO. */
export function validatePlanInput(input: Record<string, unknown>): { ok: true; value: Omit<MembershipPlan, 'id'> } | { ok: false; error: string } {
  const name = String(input.name ?? '').trim()
  if (name.length < 3) return { ok: false, error: 'El nombre debe tener al menos 3 caracteres.' }
  const slug = String(input.slug ?? '').trim().toLowerCase() || name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  if (!SLUG_RE.test(slug) || slug.length > 60) return { ok: false, error: 'El identificador (slug) solo admite minúsculas, números y guiones.' }
  const amount = Math.round(Number(input.amount) * 100) / 100
  if (!(amount > 0)) return { ok: false, error: 'El monto debe ser mayor que cero.' }
  const unit = String(input.intervalUnit ?? 'month') as IntervalUnit
  if (!['week', 'month', 'year'].includes(unit)) return { ok: false, error: 'Periodicidad inválida.' }
  const intervalCount = Math.trunc(Number(input.intervalCount ?? 1))
  if (!(intervalCount >= 1 && intervalCount <= 24)) return { ok: false, error: 'La frecuencia debe estar entre 1 y 24.' }
  const inst = input.installments === '' || input.installments == null ? null : Math.trunc(Number(input.installments))
  if (inst != null && !(inst >= 1 && inst <= 120)) return { ok: false, error: 'Las cuotas deben estar entre 1 y 120 (vacío = indefinida).' }
  const trialDays = Math.trunc(Number(input.trialDays ?? 0))
  if (!(trialDays >= 0 && trialDays <= 365)) return { ok: false, error: 'La prueba gratis debe estar entre 0 y 365 días.' }
  const collection = (input.collection === 'subscription' ? 'subscription' : 'link') as MembershipCollection
  const maxRetries = Math.trunc(Number(input.maxRetries ?? 3))
  const graceDays = Math.trunc(Number(input.graceDays ?? 5))
  if (!(maxRetries >= 0 && maxRetries <= 10) || !(graceDays >= 0 && graceDays <= 60)) return { ok: false, error: 'Reintentos (0–10) o días de gracia (0–60) inválidos.' }
  const selfCancel = (['end_of_period', 'immediate', 'none'].includes(String(input.selfCancel)) ? input.selfCancel : 'end_of_period') as SelfCancel
  const currency = String(input.currency ?? 'COP').toUpperCase()
  if (!/^[A-Z]{3}$/.test(currency)) return { ok: false, error: 'Moneda inválida.' }
  return {
    ok: true,
    value: {
      slug, name: name.slice(0, 120), description: input.description ? String(input.description).slice(0, 2000) : null,
      amount, currency, intervalUnit: unit, intervalCount, installments: inst, trialDays, collection, maxRetries, graceDays, selfCancel,
      active: input.active !== false,
    },
  }
}

// ── Cobranza (dunning) — planificador PURO ────────────────────────────────────

export type BillingAction =
  | { type: 'create_charge'; membershipId: number; cycle: number; amount: number; currency: string; dueAt: string }
  | { type: 'overdue'; membershipId: number; chargeId: number; attempt: number; nextAttemptAt: string }
  | { type: 'remind'; membershipId: number; chargeId: number; attempt: number; nextAttemptAt: string }
  | { type: 'suspend'; membershipId: number; chargeId: number }
  | { type: 'end'; membershipId: number }

/** Días de anticipación con que se crea y avisa la próxima cuota. */
export const CHARGE_LEAD_DAYS = 3
const DAY = 86_400_000

/**
 * Decide las acciones de cobranza de las membresías por ENLACE. PURO.
 * - Crea la cuota siguiente `CHARGE_LEAD_DAYS` antes del fin de la vigencia (o del fin de la prueba).
 * - Cuota vencida: pasa a `past_due` y recuerda cada `ceil(gracia / reintentos)` días.
 * - Agotados los reintentos o la gracia: `suspended` (la cuota se puede pagar igual y reactiva).
 * - Cancelada al fin de periodo o cuotas completas: `ended` al vencer la vigencia.
 */
export function planBillingActions(input: {
  memberships: Membership[]; plans: Map<number, MembershipPlan>; charges: MembershipCharge[]; now?: Date
}): BillingAction[] {
  const now = input.now ?? new Date()
  const out: BillingAction[] = []
  const byMembership = new Map<number, MembershipCharge[]>()
  for (const c of input.charges) byMembership.set(c.membershipId, [...(byMembership.get(c.membershipId) ?? []), c])

  for (const m of input.memberships) {
    const plan = input.plans.get(m.planId)
    if (!plan || m.status === 'ended' || m.status === 'pending') continue
    const charges = byMembership.get(m.id) ?? []
    const cpe = m.currentPeriodEnd ? new Date(m.currentPeriodEnd) : null
    const finished = m.cancelAtPeriodEnd || installmentsDone(plan, m.cyclesPaid)

    if (finished) {
      if (cpe && cpe.getTime() <= now.getTime()) out.push({ type: 'end', membershipId: m.id })
      continue
    }
    if (m.collection !== 'link') continue

    const nextCycle = m.cyclesPaid + 1
    const pending = charges.find((c) => c.status === 'pending')
    if (!pending && cpe && cpe.getTime() - now.getTime() <= CHARGE_LEAD_DAYS * DAY && !charges.some((c) => c.cycle === nextCycle)) {
      out.push({ type: 'create_charge', membershipId: m.id, cycle: nextCycle, amount: plan.amount, currency: plan.currency, dueAt: cpe.toISOString() })
      continue
    }
    if (!pending) continue
    const due = new Date(pending.dueAt)
    if (due.getTime() > now.getTime() || m.status === 'suspended') continue
    const step = Math.max(1, Math.ceil(plan.graceDays / Math.max(1, plan.maxRetries)))
    const graceOver = now.getTime() >= due.getTime() + plan.graceDays * DAY
    if (pending.attempts === 0) {
      if (plan.maxRetries === 0 || graceOver) { out.push({ type: 'suspend', membershipId: m.id, chargeId: pending.id }); continue }
      out.push({ type: 'overdue', membershipId: m.id, chargeId: pending.id, attempt: 1, nextAttemptAt: new Date(now.getTime() + step * DAY).toISOString() })
      continue
    }
    if (pending.attempts >= plan.maxRetries || graceOver) { out.push({ type: 'suspend', membershipId: m.id, chargeId: pending.id }); continue }
    if (pending.nextAttemptAt && new Date(pending.nextAttemptAt).getTime() <= now.getTime()) {
      out.push({ type: 'remind', membershipId: m.id, chargeId: pending.id, attempt: pending.attempts + 1, nextAttemptAt: new Date(now.getTime() + step * DAY).toISOString() })
    }
  }
  return out
}

/** Conteos para el panel (AC-4 de HU-311). PURO. */
export function membershipCounts(rows: Array<{ status: MembershipStatus }>): Record<MembershipStatus | 'total', number> {
  const out = { pending: 0, trialing: 0, active: 0, past_due: 0, suspended: 0, ended: 0, total: 0 }
  for (const r of rows) { out[r.status] = (out[r.status] ?? 0) + 1; out.total++ }
  return out
}

// ── Enlaces y referencias de pago ─────────────────────────────────────────────

const LINK_DOMAIN = 'membership-charge'

export function signChargeLink(tenantId: string, chargeId: number, secret: string): string {
  return createHmac('sha256', secret).update(`${LINK_DOMAIN}:${tenantId}:${chargeId}`).digest('base64url')
}

export function verifyChargeLink(tenantId: string, chargeId: number, sig: string | null | undefined, secret: string | undefined): boolean {
  if (!sig || !secret || !Number.isInteger(chargeId) || chargeId <= 0) return false
  const a = Buffer.from(signChargeLink(tenantId, chargeId, secret))
  const b = Buffer.from(sig)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** Referencia de pago de una cuota (no es un pedido). */
export const chargePaymentReference = (chargeId: number, now = Date.now()) => `MEM-${chargeId}-${now}`
export function parseChargeReference(ref: string | null | undefined): { chargeId: number } | null {
  const m = ref?.match(/^MEM-(\d+)-\d+$/)
  return m ? { chargeId: Number(m[1]) } : null
}
/** Referencia externa de una suscripción en la pasarela. */
export const subscriptionReference = (membershipId: number) => `MEMS-${membershipId}`
export function parseSubscriptionReference(ref: string | null | undefined): { membershipId: number } | null {
  const m = ref?.match(/^MEMS-(\d+)$/)
  return m ? { membershipId: Number(m[1]) } : null
}

// ── Datos: planes ─────────────────────────────────────────────────────────────

export async function listMembershipPlans(db: Db, opts: { activeOnly?: boolean } = {}): Promise<{ plans: MembershipPlan[]; supported: boolean }> {
  let q = t(db).from('membership_plans').select('*').order('created_at', { ascending: true })
  if (opts.activeOnly) q = q.eq('active', true)
  const { data, error } = await q
  if (error) return { plans: [], supported: false }
  return { plans: (data ?? []).map(toPlan), supported: true }
}

export async function getMembershipPlan(db: Db, by: { id?: number; slug?: string }): Promise<MembershipPlan | null> {
  let q = t(db).from('membership_plans').select('*')
  q = by.id ? q.eq('id', by.id) : q.eq('slug', by.slug ?? '')
  const { data, error } = await q.maybeSingle()
  if (error || !data) return null
  return toPlan(data)
}

export async function saveMembershipPlan(db: Db, tenantId: string, input: Record<string, unknown>, id?: number): Promise<{ ok: true; plan: MembershipPlan } | { ok: false; error: string }> {
  const v = validatePlanInput(input)
  if ('error' in v) return { ok: false, error: v.error }
  const p = v.value
  const row = {
    tenant_id: tenantId, slug: p.slug, name: p.name, description: p.description, amount: p.amount, currency: p.currency,
    interval_unit: p.intervalUnit, interval_count: p.intervalCount, installments: p.installments, trial_days: p.trialDays,
    collection: p.collection, max_retries: p.maxRetries, grace_days: p.graceDays, self_cancel: p.selfCancel, active: p.active,
    updated_at: new Date().toISOString(),
  }
  const q = id ? t(db).from('membership_plans').update(row).eq('id', id) : t(db).from('membership_plans').insert(row)
  const { data, error } = await q.select('*').single()
  if (error) return { ok: false, error: /duplicate|unique/i.test(error.message ?? '') ? 'Ya existe un plan con ese identificador.' : 'No se pudo guardar el plan.' }
  return { ok: true, plan: toPlan(data) }
}

// ── Datos: membresías ─────────────────────────────────────────────────────────

export async function createMembership(db: Db, tenantId: string, input: {
  plan: MembershipPlan; email: string; name?: string | null; customerId?: string | null
  idempotencyKey?: string | null; utm?: Record<string, string>; provider?: string | null; now?: Date
}): Promise<{ membership: Membership; charge: MembershipCharge | null; reused: boolean }> {
  const now = input.now ?? new Date()
  const key = input.idempotencyKey && input.idempotencyKey.length <= 100 ? input.idempotencyKey : null
  if (key) {
    const { data } = await t(db).from('memberships').select('*').eq('idempotency_key', key).maybeSingle()
    if (data) {
      const { data: ch } = await t(db).from('membership_charges').select('*').eq('membership_id', data.id).eq('cycle', 1).maybeSingle()
      return { membership: toMembership(data), charge: ch ? toCharge(ch) : null, reused: true }
    }
  }
  const trial = input.plan.trialDays > 0
  const trialEnd = trial ? new Date(now.getTime() + input.plan.trialDays * DAY) : null
  const { data, error } = await t(db).from('memberships').insert({
    tenant_id: tenantId, plan_id: input.plan.id, customer_email: input.email.trim().toLowerCase(), customer_name: input.name ?? null,
    customer_id: input.customerId ?? null, status: trial && input.plan.collection === 'link' ? 'trialing' : 'pending',
    collection: input.plan.collection, provider: input.provider ?? null, idempotency_key: key, utm: input.utm ?? {},
    started_at: trial && input.plan.collection === 'link' ? now.toISOString() : null,
    current_period_start: trialEnd ? now.toISOString() : null, current_period_end: trialEnd ? trialEnd.toISOString() : null,
  }).select('*').single()
  if (error) throw error
  const membership = toMembership(data)
  await logMembershipEvent(db, tenantId, membership.id, { type: 'created', toStatus: membership.status, data: { plan: input.plan.slug } })
  if (input.plan.collection !== 'link' || trial) return { membership, charge: null, reused: false }
  const charge = await createCharge(db, tenantId, { membershipId: membership.id, cycle: 1, amount: input.plan.amount, currency: input.plan.currency, dueAt: now.toISOString() })
  return { membership, charge, reused: false }
}

export async function createCharge(db: Db, tenantId: string, c: { membershipId: number; cycle: number; amount: number; currency: string; dueAt: string }): Promise<MembershipCharge> {
  const { data, error } = await t(db).from('membership_charges').upsert({
    tenant_id: tenantId, membership_id: c.membershipId, cycle: c.cycle, amount: c.amount, currency: c.currency, due_at: c.dueAt,
  }, { onConflict: 'membership_id,cycle', ignoreDuplicates: false }).select('*').single()
  if (error) throw error
  return toCharge(data)
}

export async function getMembership(db: Db, id: number): Promise<Membership | null> {
  const { data, error } = await t(db).from('memberships').select('*').eq('id', id).maybeSingle()
  return error || !data ? null : toMembership(data)
}

export async function findMembershipByProviderRef(db: Db, providerRef: string): Promise<Membership | null> {
  const { data } = await t(db).from('memberships').select('*').eq('provider_ref', providerRef).maybeSingle()
  return data ? toMembership(data) : null
}

export async function setMembershipProviderRef(db: Db, id: number, provider: string, providerRef: string): Promise<void> {
  await t(db).from('memberships').update({ provider, provider_ref: providerRef, updated_at: new Date().toISOString() }).eq('id', id)
}

export async function getMembershipDetail(db: Db, id: number): Promise<{ membership: Membership; plan: MembershipPlan | null; charges: MembershipCharge[]; events: Row[] } | null> {
  const membership = await getMembership(db, id)
  if (!membership) return null
  const [plan, ch, ev] = await Promise.all([
    getMembershipPlan(db, { id: membership.planId }),
    t(db).from('membership_charges').select('*').eq('membership_id', id).order('cycle', { ascending: false }),
    t(db).from('membership_events').select('*').eq('membership_id', id).order('created_at', { ascending: false }).limit(100),
  ])
  return { membership, plan, charges: (ch.data ?? []).map(toCharge), events: ev.data ?? [] }
}

export async function listMemberships(db: Db, opts: { status?: MembershipStatus; planId?: number; q?: string; limit?: number } = {}): Promise<{ rows: Membership[]; counts: ReturnType<typeof membershipCounts>; supported: boolean }> {
  let q = t(db).from('memberships').select('*').order('created_at', { ascending: false }).limit(Math.min(opts.limit ?? 100, 500))
  if (opts.status) q = q.eq('status', opts.status)
  if (opts.planId) q = q.eq('plan_id', opts.planId)
  if (opts.q) q = q.ilike('customer_email', `%${opts.q.replace(/[%_,()]/g, '')}%`)
  const [{ data, error }, all] = await Promise.all([q, t(db).from('memberships').select('status').limit(20000)])
  if (error) return { rows: [], counts: membershipCounts([]), supported: false }
  return { rows: (data ?? []).map(toMembership), counts: membershipCounts(all.data ?? []), supported: true }
}

export async function listMembershipsForCustomer(db: Db, email: string): Promise<Array<{ membership: Membership; plan: MembershipPlan | null; charges: MembershipCharge[] }>> {
  const { data, error } = await t(db).from('memberships').select('*').eq('customer_email', email.trim().toLowerCase()).neq('status', 'pending').order('created_at', { ascending: false })
  if (error || !data?.length) return []
  const ids = data.map((r: Row) => r.id)
  const planIds = [...new Set(data.map((r: Row) => r.plan_id))]
  const [ch, pl] = await Promise.all([
    t(db).from('membership_charges').select('*').in('membership_id', ids).order('cycle', { ascending: false }),
    t(db).from('membership_plans').select('*').in('id', planIds),
  ])
  const plans = new Map<number, MembershipPlan>((pl.data ?? []).map((r: Row) => [Number(r.id), toPlan(r)]))
  return data.map((r: Row) => ({
    membership: toMembership(r), plan: plans.get(Number(r.plan_id)) ?? null,
    charges: (ch.data ?? []).filter((c: Row) => Number(c.membership_id) === Number(r.id)).map(toCharge),
  }))
}

async function logMembershipEvent(db: Db, tenantId: string, membershipId: number, e: {
  type: string; fromStatus?: string | null; toStatus?: string | null; data?: Record<string, unknown>; providerEventId?: string | null; actorEmail?: string | null
}): Promise<boolean> {
  const { error } = await t(db).from('membership_events').insert({
    tenant_id: tenantId, membership_id: membershipId, type: e.type, from_status: e.fromStatus ?? null, to_status: e.toStatus ?? null,
    data: e.data ?? {}, provider_event_id: e.providerEventId ?? null, actor_email: e.actorEmail ?? null,
  })
  if (error && /duplicate|unique/i.test(error.message ?? '')) return false
  return !error
}

/**
 * Aplica un evento a la membresía (y registra el historial). Devuelve el nuevo
 * estado o null si el evento no aplica. `providerEventId` deduplica webhooks.
 */
export async function applyMembershipEvent(db: Db, tenantId: string, membershipId: number, event: MembershipEvent, opts: {
  plan?: MembershipPlan | null; providerEventId?: string | null; actorEmail?: string | null; data?: Record<string, unknown>; now?: Date
} = {}): Promise<{ status: MembershipStatus; changed: boolean } | null> {
  const now = opts.now ?? new Date()
  const m = await getMembership(db, membershipId)
  if (!m) return null
  const to = transitionMembership(m.status, event)
  if (!to) return null
  if (opts.providerEventId) {
    const fresh = await logMembershipEvent(db, tenantId, m.id, { type: event, fromStatus: m.status, toStatus: to, data: opts.data, providerEventId: opts.providerEventId, actorEmail: opts.actorEmail })
    if (!fresh) return { status: m.status, changed: false } // evento repetido
  }
  const patch: Row = { status: to, updated_at: now.toISOString() }
  if (event === 'payment_succeeded') {
    const plan = opts.plan ?? await getMembershipPlan(db, { id: m.planId })
    if (plan) {
      const p = nextPeriod(plan, m.currentPeriodEnd, now)
      patch.current_period_start = p.start.toISOString()
      patch.current_period_end = p.end.toISOString()
      patch.cycles_paid = m.cyclesPaid + 1
      if (installmentsDone(plan, m.cyclesPaid + 1)) patch.cancel_at_period_end = true
    }
    if (!m.startedAt) patch.started_at = now.toISOString()
  }
  if (to === 'ended') patch.ended_at = now.toISOString()
  await t(db).from('memberships').update(patch).eq('id', m.id)
  if (!opts.providerEventId) await logMembershipEvent(db, tenantId, m.id, { type: event, fromStatus: m.status, toStatus: to, data: opts.data, actorEmail: opts.actorEmail })
  return { status: to, changed: to !== m.status || event === 'payment_succeeded' }
}

/** Programa la cancelación al fin del periodo (sin más cobros). */
export async function scheduleMembershipCancel(db: Db, tenantId: string, membershipId: number, actorEmail?: string | null): Promise<void> {
  await t(db).from('memberships').update({ cancel_at_period_end: true, updated_at: new Date().toISOString() }).eq('id', membershipId)
  await t(db).from('membership_charges').update({ status: 'canceled', updated_at: new Date().toISOString() }).eq('membership_id', membershipId).eq('status', 'pending')
  await logMembershipEvent(db, tenantId, membershipId, { type: 'cancel_scheduled', actorEmail })
}

// ── Datos: cuotas ─────────────────────────────────────────────────────────────

export async function getCharge(db: Db, chargeId: number): Promise<MembershipCharge | null> {
  const { data, error } = await t(db).from('membership_charges').select('*').eq('id', chargeId).maybeSingle()
  return error || !data ? null : toCharge(data)
}

/**
 * Registra el pago de una cuota (idempotente por transacción) y activa/renueva la
 * membresía. Rechaza montos menores a la cuota (defensa ante manipulación).
 */
export async function markChargePaid(db: Db, tenantId: string, chargeId: number, p: { provider: string; providerRef: string; amount: number | null; now?: Date }): Promise<'applied' | 'duplicate' | 'not_found' | 'amount_mismatch' | 'not_payable'> {
  const now = p.now ?? new Date()
  const c = await getCharge(db, chargeId)
  if (!c) return 'not_found'
  if (c.status === 'paid') return 'duplicate'
  if (c.status === 'canceled') return 'not_payable'
  if (p.amount == null || p.amount + 0.01 < c.amount) return 'amount_mismatch'
  const { data } = await t(db).from('membership_charges')
    .update({ status: 'paid', paid_at: now.toISOString(), provider: p.provider, provider_ref: p.providerRef, updated_at: now.toISOString() })
    .eq('id', c.id).neq('status', 'paid').select('id')
  if (!data?.length) return 'duplicate' // otra entrega del webhook ganó la carrera
  await applyMembershipEvent(db, tenantId, c.membershipId, 'payment_succeeded', { data: { chargeId: c.id, cycle: c.cycle, providerRef: p.providerRef }, now })
  return 'applied'
}

/** Cobro de una suscripción gestionada por la pasarela (cada cobro crea su cuota). */
export async function recordSubscriptionPayment(db: Db, tenantId: string, membershipId: number, p: {
  provider: string; paymentId: string; approved: boolean; amount: number | null; currency?: string; now?: Date
}): Promise<'applied' | 'failed' | 'duplicate' | 'not_found'> {
  const now = p.now ?? new Date()
  const m = await getMembership(db, membershipId)
  if (!m) return 'not_found'
  const { data: dup } = await t(db).from('membership_charges').select('id').eq('membership_id', m.id).eq('provider_ref', p.paymentId).maybeSingle()
  if (dup) return 'duplicate'
  if (!p.approved) {
    await applyMembershipEvent(db, tenantId, m.id, 'payment_failed', { providerEventId: `${p.provider}:fail:${p.paymentId}`, data: { paymentId: p.paymentId }, now })
    return 'failed'
  }
  await t(db).from('membership_charges').insert({
    tenant_id: tenantId, membership_id: m.id, cycle: m.cyclesPaid + 1, amount: p.amount ?? 0, currency: p.currency ?? 'COP',
    status: 'paid', due_at: now.toISOString(), paid_at: now.toISOString(), provider: p.provider, provider_ref: p.paymentId,
  })
  await applyMembershipEvent(db, tenantId, m.id, 'payment_succeeded', { providerEventId: `${p.provider}:pay:${p.paymentId}`, data: { paymentId: p.paymentId }, now })
  return 'applied'
}

/** Marca una cuota como pagada desde el panel (pago en efectivo/transferencia), auditado. */
export async function markChargePaidManually(db: Db, tenantId: string, chargeId: number, actorEmail: string): Promise<'applied' | 'duplicate' | 'not_found' | 'amount_mismatch' | 'not_payable'> {
  const c = await getCharge(db, chargeId)
  if (!c) return 'not_found'
  return markChargePaid(db, tenantId, chargeId, { provider: 'manual', providerRef: `manual:${actorEmail}:${Date.now()}`, amount: c.amount })
}

// ── Cobranza: ejecución ───────────────────────────────────────────────────────

export interface BillingNotice { kind: 'charge_due' | 'overdue' | 'reminder' | 'suspended' | 'ended'; membership: Membership; plan: MembershipPlan; charge?: MembershipCharge }

/** Ejecuta la cobranza de UN tenant y devuelve los avisos a enviar por correo. */
export async function runMembershipBilling(db: Db, tenantId: string, now = new Date()): Promise<{ actions: number; notices: BillingNotice[] }> {
  const [ms, pl, ch] = await Promise.all([
    t(db).from('memberships').select('*').in('status', ['trialing', 'active', 'past_due', 'suspended']).limit(5000),
    t(db).from('membership_plans').select('*'),
    t(db).from('membership_charges').select('*').in('status', ['pending', 'paid']).gte('due_at', new Date(now.getTime() - 400 * DAY).toISOString()).limit(20000),
  ])
  if (ms.error || pl.error) return { actions: 0, notices: [] }
  const memberships: Membership[] = (ms.data ?? []).map(toMembership)
  const plans = new Map<number, MembershipPlan>((pl.data ?? []).map((r: Row) => [Number(r.id), toPlan(r)]))
  const charges: MembershipCharge[] = (ch.data ?? []).map(toCharge)
  const actions = planBillingActions({ memberships, plans, charges, now })
  const byId = new Map<number, Membership>(memberships.map((m) => [m.id, m]))
  const notices: BillingNotice[] = []
  for (const a of actions) {
    const m = byId.get(a.membershipId)!
    const plan = plans.get(m.planId)!
    if (a.type === 'create_charge') {
      const charge = await createCharge(db, tenantId, a)
      notices.push({ kind: 'charge_due', membership: m, plan, charge })
    } else if (a.type === 'overdue' || a.type === 'remind') {
      const { data } = await t(db).from('membership_charges').update({ attempts: a.attempt, next_attempt_at: a.nextAttemptAt, last_notified_at: now.toISOString(), updated_at: now.toISOString() }).eq('id', a.chargeId).select('*').single()
      if (a.type === 'overdue') await applyMembershipEvent(db, tenantId, m.id, 'payment_failed', { data: { chargeId: a.chargeId, reason: 'vencida' }, now })
      notices.push({ kind: a.type === 'overdue' ? 'overdue' : 'reminder', membership: m, plan, charge: data ? toCharge(data) : undefined })
    } else if (a.type === 'suspend') {
      await applyMembershipEvent(db, tenantId, m.id, m.status === 'past_due' ? 'retries_exhausted' : 'admin_suspend', { data: { chargeId: a.chargeId, reason: 'impago' }, now })
      notices.push({ kind: 'suspended', membership: m, plan, charge: charges.find((c) => c.id === a.chargeId) })
    } else if (a.type === 'end') {
      await applyMembershipEvent(db, tenantId, m.id, 'period_ended', { now })
      notices.push({ kind: 'ended', membership: m, plan })
    }
  }
  return { actions: actions.length, notices }
}

/** Tenants con membresías vivas (única lectura cross-tenant del barrido; solo `tenant_id`). */
export async function listTenantsWithMemberships(db: Db): Promise<string[]> {
  const { data, error } = await t(db).from('memberships').select('tenant_id').in('status', ['trialing', 'active', 'past_due', 'suspended']).limit(20000)
  if (error) return []
  return [...new Set(((data ?? []) as Array<{ tenant_id: string }>).map((r) => r.tenant_id))]
}

// ── Correos (PURO) ────────────────────────────────────────────────────────────

export type MembershipMailKind = BillingNotice['kind'] | 'welcome' | 'receipt' | 'canceled'

const escHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string)
const fmtDate = (iso: string | null | undefined) => {
  if (!iso) return ''
  try { return new Date(iso).toLocaleDateString('es-CO', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) } catch { return iso.slice(0, 10) }
}

/** Asunto y HTML del aviso de membresía. `money` formatea montos en la moneda del plan. PURO. */
export function membershipEmail(kind: MembershipMailKind, ctx: {
  storeName: string; customerName: string | null; planName: string; amount?: number | null; dueAt?: string | null
  periodEnd?: string | null; payUrl?: string | null; accountUrl?: string | null; money: (n: number) => string
}): { subject: string; html: string } {
  const plan = escHtml(ctx.planName)
  const amount = ctx.amount != null ? ctx.money(ctx.amount) : ''
  const lines: Record<MembershipMailKind, [string, string]> = {
    welcome: [`¡Bienvenido a ${ctx.planName}!`, `Tu inscripción a <strong>${plan}</strong> quedó registrada.${ctx.periodEnd ? ` Tu periodo de prueba va hasta el <strong>${fmtDate(ctx.periodEnd)}</strong>; antes te enviaremos el enlace de la primera cuota.` : ''}`],
    receipt: [`Recibimos tu pago de ${ctx.planName}`, `Registramos tu pago de <strong>${amount}</strong> para <strong>${plan}</strong>.${ctx.periodEnd ? ` Tu membresía está activa hasta el <strong>${fmtDate(ctx.periodEnd)}</strong>.` : ''}`],
    charge_due: [`Tu próxima cuota de ${ctx.planName}`, `Tu cuota de <strong>${amount}</strong> para <strong>${plan}</strong> vence el <strong>${fmtDate(ctx.dueAt)}</strong>. Puedes pagarla desde ya con el botón.`],
    overdue: [`Tu cuota de ${ctx.planName} está vencida`, `No hemos recibido el pago de <strong>${amount}</strong> de <strong>${plan}</strong> (venció el ${fmtDate(ctx.dueAt)}). Págala para mantener tu acceso.`],
    reminder: [`Recordatorio: cuota pendiente de ${ctx.planName}`, `Tu cuota de <strong>${amount}</strong> de <strong>${plan}</strong> sigue pendiente. Si no se paga pronto, tu membresía se suspenderá.`],
    suspended: [`Tu membresía ${ctx.planName} fue suspendida`, `Suspendimos <strong>${plan}</strong> por falta de pago. Puedes reactivarla en cualquier momento pagando la cuota pendiente de <strong>${amount}</strong>.`],
    ended: [`Tu membresía ${ctx.planName} terminó`, `<strong>${plan}</strong> llegó a su fin. Gracias por haber sido parte.`],
    canceled: [`Cancelaste ${ctx.planName}`, `Registramos la cancelación de <strong>${plan}</strong>.${ctx.periodEnd ? ` Conservas el acceso hasta el <strong>${fmtDate(ctx.periodEnd)}</strong> y no se harán más cobros.` : ' No se harán más cobros.'}`],
  }
  const [subject, body] = lines[kind]
  const cta = ctx.payUrl && ['charge_due', 'overdue', 'reminder', 'suspended'].includes(kind)
    ? `<p style="margin:24px 0"><a href="${escHtml(ctx.payUrl)}" style="background:#111827;color:#fff;padding:12px 22px;border-radius:999px;text-decoration:none;font-weight:600">Pagar ${amount}</a></p>` : ''
  const account = ctx.accountUrl ? `<p style="color:#6b7280;font-size:13px">Consulta tu membresía en <a href="${escHtml(ctx.accountUrl)}">Mi cuenta</a>.</p>` : ''
  const html = `<div style="font-family:system-ui,sans-serif;max-width:520px;margin:auto;color:#1f2937">
    <p>Hola${ctx.customerName ? `, <strong>${escHtml(ctx.customerName)}</strong>` : ''}.</p><p>${body}</p>${cta}${account}
    <p style="color:#6b7280;font-size:12px">${escHtml(ctx.storeName)}</p></div>`
  return { subject, html }
}
