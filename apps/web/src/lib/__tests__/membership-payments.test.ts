/** @jest-environment node */
jest.mock('@merkiai/database', () => {
  const actual = jest.requireActual('@merkiai/database/testing').realDataFns()
  return {
    ...actual,
    markChargePaid: jest.fn(async () => 'applied'),
    recordSubscriptionPayment: jest.fn(async () => 'applied'),
    getCharge: jest.fn(async () => ({ id: 7, membershipId: 3, cycle: 2, amount: 100, currency: 'COP', status: 'paid', dueAt: '2026-01-01' })),
    getMembership: jest.fn(async () => ({ id: 3, planId: 1, customerEmail: 'a@b.co', customerName: 'Ana', currentPeriodEnd: '2026-03-01' })),
    getMembershipPlan: jest.fn(async () => ({ id: 1, name: 'Mensual', amount: 100, currency: 'COP' })),
    resolveEmailConfig: jest.fn(async () => null),
    safeLog: jest.fn(),
  }
})
jest.mock('../machine-db', () => ({ getMachineDb: () => ({}) }))
jest.mock('../merkiai-pagos', () => ({ hydrateManagedPayment: async (x: unknown) => x, gatewayMethod: (p: string) => p }))

import { handleMembershipWebhook, isMembershipReference } from '../membership-payments'
import { markChargePaid, recordSubscriptionPayment } from '@merkiai/database'

beforeEach(() => jest.clearAllMocks())

describe('webhook de membresías (E20 · HU-313)', () => {
  it('reconoce referencias de cuota y de suscripción, no las de pedidos ni cartera', () => {
    expect(isMembershipReference('MEM-7-1700000000')).toBe(true)
    expect(isMembershipReference('MEMS-3')).toBe(true)
    expect(isMembershipReference('CXC-1-2')).toBe(false)
    expect(isMembershipReference('ORD-123')).toBe(false)
  })

  it('cuota aprobada → registra el pago con el monto de la pasarela', async () => {
    const res = await handleMembershipWebhook({ tenantId: 't1', provider: 'wompi', reference: 'MEM-7-1700000000', approved: true, paymentId: 'tx1', amount: 100 })
    expect(await res.json()).toEqual({ ok: true, membership: 'applied' })
    expect(markChargePaid).toHaveBeenCalledWith({}, 't1', 7, { provider: 'wompi', providerRef: 'tx1', amount: 100 })
  })

  it('cuota rechazada → no cambia nada (la cobranza recuerda)', async () => {
    const res = await handleMembershipWebhook({ tenantId: 't1', provider: 'wompi', reference: 'MEM-7-1700000000', approved: false, paymentId: 'tx1', amount: 100 })
    expect(await res.json()).toEqual({ ok: true, membership: 'not_approved' })
    expect(markChargePaid).not.toHaveBeenCalled()
  })

  it('cobro de suscripción → se registra (aprobado o fallido)', async () => {
    await handleMembershipWebhook({ tenantId: 't1', provider: 'mercadopago', reference: 'MEMS-3', approved: false, paymentId: 'p9', amount: 100 })
    expect(recordSubscriptionPayment).toHaveBeenCalledWith({}, 't1', 3, { provider: 'mercadopago', paymentId: 'p9', approved: false, amount: 100 })
  })

  it('error al aplicar → 500 para que la pasarela reintente', async () => {
    ;(markChargePaid as jest.Mock).mockRejectedValueOnce(new Error('db'))
    const res = await handleMembershipWebhook({ tenantId: 't1', provider: 'bold', reference: 'MEM-7-1', approved: true, paymentId: 'x', amount: 100 })
    expect(res.status).toBe(500)
  })
})
