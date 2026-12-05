import {
  addInterval, transitionMembership, nextPeriod, installmentsDone, describeInterval, validatePlanInput,
  planBillingActions, membershipCounts, signChargeLink, verifyChargeLink, chargePaymentReference, parseChargeReference,
  subscriptionReference, parseSubscriptionReference, CHARGE_LEAD_DAYS, membershipEmail,
  type Membership, type MembershipPlan, type MembershipCharge,
} from '../memberships'
import { recurringCapabilities, effectiveCollection, mpFrequency, MercadoPagoSubscriptions } from '../../providers/payment/recurring'

const plan = (p: Partial<MembershipPlan> = {}): MembershipPlan => ({
  id: 1, slug: 'mensual', name: 'Mensual', description: null, amount: 100000, currency: 'COP', intervalUnit: 'month', intervalCount: 1,
  installments: null, trialDays: 0, collection: 'link', maxRetries: 3, graceDays: 6, selfCancel: 'end_of_period', active: true, ...p,
})
const mem = (m: Partial<Membership> = {}): Membership => ({
  id: 10, planId: 1, customerEmail: 'a@b.co', customerName: 'Ana', customerId: null, status: 'active', collection: 'link',
  startedAt: '2026-01-01T00:00:00Z', currentPeriodStart: '2026-01-01T00:00:00Z', currentPeriodEnd: '2026-02-01T00:00:00Z',
  cyclesPaid: 1, cancelAtPeriodEnd: false, endedAt: null, provider: 'wompi', providerRef: null, createdAt: '2026-01-01T00:00:00Z', ...m,
})
const charge = (c: Partial<MembershipCharge> = {}): MembershipCharge => ({
  id: 50, membershipId: 10, cycle: 2, amount: 100000, currency: 'COP', status: 'pending', dueAt: '2026-02-01T00:00:00Z',
  paidAt: null, attempts: 0, nextAttemptAt: null, lastNotifiedAt: null, provider: null, providerRef: null, ...c,
})
const plans = (p = plan()) => new Map([[p.id, p]])

describe('periodos (HU-311)', () => {
  it('suma meses conservando el día o usando el último día del mes', () => {
    expect(addInterval(new Date('2026-01-31T10:00:00Z'), 'month').toISOString()).toBe('2026-02-28T10:00:00.000Z')
    expect(addInterval(new Date('2026-01-15T00:00:00Z'), 'month', 3).toISOString()).toBe('2026-04-15T00:00:00.000Z')
    expect(addInterval(new Date('2024-02-29T00:00:00Z'), 'year').toISOString()).toBe('2025-02-28T00:00:00.000Z')
    expect(addInterval(new Date('2026-01-01T00:00:00Z'), 'week', 2).toISOString()).toBe('2026-01-15T00:00:00.000Z')
  })
  it('pagar antes extiende desde el fin; pagar tarde arranca hoy', () => {
    const now = new Date('2026-01-25T00:00:00Z')
    expect(nextPeriod(plan(), '2026-02-01T00:00:00Z', now).start.toISOString()).toBe('2026-02-01T00:00:00.000Z')
    const late = nextPeriod(plan(), '2026-01-10T00:00:00Z', now)
    expect(late.start.toISOString()).toBe(now.toISOString())
    expect(late.end.toISOString()).toBe('2026-02-25T00:00:00.000Z')
  })
  it('cuotas completas y descripción', () => {
    expect(installmentsDone(plan({ installments: 6 }), 6)).toBe(true)
    expect(installmentsDone(plan(), 99)).toBe(false)
    expect(describeInterval(plan())).toBe('mensual')
    expect(describeInterval(plan({ intervalUnit: 'week', intervalCount: 2, installments: 4 }))).toBe('cada 2 semanas · 4 cuotas')
  })
})

describe('máquina de estados (HU-311 AC-2)', () => {
  it('el pago activa y reactiva; el impago pasa a mora y luego a suspendida', () => {
    expect(transitionMembership('pending', 'payment_succeeded')).toBe('active')
    expect(transitionMembership('active', 'payment_failed')).toBe('past_due')
    expect(transitionMembership('past_due', 'retries_exhausted')).toBe('suspended')
    expect(transitionMembership('suspended', 'payment_succeeded')).toBe('active')
  })
  it('rechaza transiciones inválidas', () => {
    expect(transitionMembership('ended', 'payment_succeeded')).toBeNull()
    expect(transitionMembership('active', 'retries_exhausted')).toBeNull()
    expect(transitionMembership('pending', 'admin_reactivate')).toBeNull()
  })
})

describe('validatePlanInput', () => {
  it('normaliza y genera el slug', () => {
    const r = validatePlanInput({ name: 'Matrícula Diplomado', amount: '350000', intervalUnit: 'month', installments: '6' })
    expect(r).toMatchObject({ ok: true, value: { slug: 'matricula-diplomado', amount: 350000, installments: 6, collection: 'link' } })
  })
  it('rechaza montos y periodicidades inválidas', () => {
    expect(validatePlanInput({ name: 'Plan', amount: 0 }).ok).toBe(false)
    expect(validatePlanInput({ name: 'Plan', amount: 10, intervalUnit: 'day' }).ok).toBe(false)
    expect(validatePlanInput({ name: 'Plan', amount: 10, slug: 'Mal Slug' }).ok).toBe(false)
  })
})

describe('cobranza · planBillingActions (HU-313)', () => {
  it(`crea la próxima cuota ${CHARGE_LEAD_DAYS} días antes del fin de la vigencia`, () => {
    const a = planBillingActions({ memberships: [mem()], plans: plans(), charges: [], now: new Date('2026-01-30T00:00:00Z') })
    expect(a).toEqual([{ type: 'create_charge', membershipId: 10, cycle: 2, amount: 100000, currency: 'COP', dueAt: '2026-02-01T00:00:00.000Z' }])
    expect(planBillingActions({ memberships: [mem()], plans: plans(), charges: [], now: new Date('2026-01-20T00:00:00Z') })).toEqual([])
  })
  it('cuota vencida → mora con próximo recordatorio; luego recordatorios y suspensión', () => {
    const now = new Date('2026-02-02T00:00:00Z')
    expect(planBillingActions({ memberships: [mem()], plans: plans(), charges: [charge()], now })[0])
      .toEqual({ type: 'overdue', membershipId: 10, chargeId: 50, attempt: 1, nextAttemptAt: '2026-02-04T00:00:00.000Z' })
    const due = charge({ attempts: 1, nextAttemptAt: '2026-02-04T00:00:00Z' })
    expect(planBillingActions({ memberships: [mem({ status: 'past_due' })], plans: plans(), charges: [due], now: new Date('2026-02-04T01:00:00Z') })[0])
      .toMatchObject({ type: 'remind', attempt: 2 })
    expect(planBillingActions({ memberships: [mem({ status: 'past_due' })], plans: plans(), charges: [charge({ attempts: 3 })], now: new Date('2026-02-05T00:00:00Z') })[0])
      .toEqual({ type: 'suspend', membershipId: 10, chargeId: 50 })
    expect(planBillingActions({ memberships: [mem({ status: 'past_due' })], plans: plans(), charges: [charge({ attempts: 1 })], now: new Date('2026-02-08T00:00:00Z') })[0])
      .toMatchObject({ type: 'suspend' })
  })
  it('sin reintentos configurados suspende al vencer', () => {
    expect(planBillingActions({ memberships: [mem()], plans: plans(plan({ maxRetries: 0 })), charges: [charge()], now: new Date('2026-02-02T00:00:00Z') })[0])
      .toMatchObject({ type: 'suspend' })
  })
  it('cancelada o con cuotas completas: termina al vencer y no crea más cuotas', () => {
    const now = new Date('2026-02-02T00:00:00Z')
    expect(planBillingActions({ memberships: [mem({ cancelAtPeriodEnd: true })], plans: plans(), charges: [], now })).toEqual([{ type: 'end', membershipId: 10 }])
    expect(planBillingActions({ memberships: [mem({ cyclesPaid: 6 })], plans: plans(plan({ installments: 6 })), charges: [], now: new Date('2026-01-30T00:00:00Z') })).toEqual([])
  })
  it('suscripciones de la pasarela no generan cuotas por enlace; pendientes se ignoran', () => {
    const now = new Date('2026-01-30T00:00:00Z')
    expect(planBillingActions({ memberships: [mem({ collection: 'subscription' }), mem({ id: 11, status: 'pending' })], plans: plans(), charges: [], now })).toEqual([])
  })
  it('conteos por estado', () => {
    expect(membershipCounts([{ status: 'active' }, { status: 'active' }, { status: 'past_due' }])).toMatchObject({ active: 2, past_due: 1, total: 3 })
  })
})

describe('enlaces y referencias', () => {
  it('firma por tenant y cuota (no reutilizable entre tiendas)', () => {
    const s = signChargeLink('t1', 5, 'secret')
    expect(verifyChargeLink('t1', 5, s, 'secret')).toBe(true)
    expect(verifyChargeLink('t2', 5, s, 'secret')).toBe(false)
    expect(verifyChargeLink('t1', 6, s, 'secret')).toBe(false)
    expect(verifyChargeLink('t1', 5, s, undefined)).toBe(false)
  })
  it('referencias de cuota y de suscripción', () => {
    expect(parseChargeReference(chargePaymentReference(7, 123))).toEqual({ chargeId: 7 })
    expect(parseChargeReference('CXC-1-2')).toBeNull()
    expect(parseSubscriptionReference(subscriptionReference(9))).toEqual({ membershipId: 9 })
    expect(parseSubscriptionReference('MEM-9-1')).toBeNull()
  })
})

describe('RecurringProvider (HU-310)', () => {
  it('capacidades por pasarela y modo efectivo', () => {
    expect(recurringCapabilities('mercadopago')).toEqual(['subscription', 'link'])
    expect(effectiveCollection('subscription', 'wompi')).toBe('link')
    expect(effectiveCollection('subscription', 'mercadopago')).toBe('subscription')
    expect(effectiveCollection('link', 'tucompra')).toBe('none')
    expect(mpFrequency('week', 2)).toEqual({ frequency: 14, frequency_type: 'days' })
    expect(mpFrequency('year', 1)).toEqual({ frequency: 12, frequency_type: 'months' })
  })
  it('Mercado Pago crea la suscripción con redirección (sin datos de tarjeta)', async () => {
    const f = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ id: 'pre_1', init_point: 'https://www.mercadopago.com.co/subscriptions/checkout?x=1' }) })
    const r = await new MercadoPagoSubscriptions('TOKEN', f as never).createSubscription({
      reason: 'Mensual', externalReference: 'MEMS-9', payerEmail: 'a@b.co', amount: 100000, currency: 'COP',
      intervalUnit: 'month', intervalCount: 1, installments: 6, trialDays: 7, backUrl: 'https://t.co/membresias/estado',
    })
    expect(r).toEqual({ providerRef: 'pre_1', redirectUrl: 'https://www.mercadopago.com.co/subscriptions/checkout?x=1' })
    const body = JSON.parse(f.mock.calls[0][1].body)
    expect(body.auto_recurring).toEqual({ frequency: 1, frequency_type: 'months', transaction_amount: 100000, currency_id: 'COP', repetitions: 6, free_trial: { frequency: 7, frequency_type: 'days' } })
    expect(f.mock.calls[0][1].headers.Authorization).toBe('Bearer TOKEN')
  })
  it('lanza si Mercado Pago responde error', async () => {
    const f = jest.fn().mockResolvedValue({ ok: false, status: 400, json: async () => ({ message: 'invalid' }) })
    await expect(new MercadoPagoSubscriptions('T', f as never).cancelSubscription('x')).rejects.toThrow('400')
  })
})

describe('membershipEmail', () => {
  const money = (n: number) => `$${n}`
  it('incluye botón de pago solo en avisos de cobro y escapa HTML', () => {
    const due = membershipEmail('charge_due', { storeName: 'Academia', customerName: '<b>Ana</b>', planName: 'Diplomado', amount: 100, dueAt: '2026-02-01T00:00:00Z', payUrl: 'https://t.co/membresias/pagar?c=1&s=x', money })
    expect(due.subject).toBe('Tu próxima cuota de Diplomado')
    expect(due.html).toContain('Pagar $100')
    expect(due.html).toContain('&lt;b&gt;Ana&lt;/b&gt;')
    expect(due.html).toContain('c=1&amp;s=x')
    const receipt = membershipEmail('receipt', { storeName: 'A', customerName: null, planName: 'P', amount: 5, payUrl: 'https://x', money })
    expect(receipt.html).not.toContain('Pagar')
  })
})
