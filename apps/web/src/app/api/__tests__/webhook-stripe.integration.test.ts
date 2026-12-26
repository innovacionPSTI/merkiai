/**
 * @jest-environment node
 *
 * HU-108 · POST /api/webhooks/stripe con firma real (StripeGateway sin mock).
 */
import { createHmac } from 'crypto'
import { NextRequest } from 'next/server'

const mockSingle = jest.fn()
const mockUpdate = jest.fn()
const mockFrom = jest.fn(() => ({
  select: jest.fn(() => ({ eq: jest.fn(() => ({ single: mockSingle, maybeSingle: mockSingle })) })),
  update: jest.fn((row: unknown) => { mockUpdate(row); return { eq: jest.fn(() => ({ select: jest.fn(() => ({ single: mockSingle, maybeSingle: mockSingle })) })) } }),
}))
const mockApplyStock = jest.fn()
const mockResolve = jest.fn()
jest.mock('@/lib/machine-db', () => ({ getMachineDb: jest.fn(() => ({ from: mockFrom })) }))
jest.mock('@merkiai/database', () => ({
  ...require('@merkiai/database/testing').realDataFns(),
  StripeGateway: jest.requireActual('@merkiai/database').StripeGateway,
  resolveActivePayment: (...a: unknown[]) => mockResolve(...a),
  resolveEmailConfig: jest.fn(async () => null),
  applyStockForOrder: (...a: unknown[]) => mockApplyStock(...a),
  markWebhookEventProcessed: jest.fn(async () => ({ duplicate: false })),
}))
jest.mock('@/lib/email', () => ({ sendOrderConfirmation: jest.fn(), sendShippingNotification: jest.fn(), deliverStorefrontEmail: jest.fn(), buildEmailConfig: jest.fn() }))
jest.mock('@/lib/shipping/shipments', () => ({ createShipmentForOrder: jest.fn().mockResolvedValue(null) }))
jest.mock('@/lib/tenant-context', () => ({ resolveTenant: jest.fn(async () => ({ tenantId: '00000000-0000-0000-0000-000000000001' })) }))

import { POST } from '../webhooks/stripe/route'

const SECRET = 'whsec_test'
const event = (type = 'checkout.session.completed', status = 'paid', amount = 25000000) => ({
  id: `evt_${type}`, type,
  data: { object: { object: 'checkout.session', client_reference_id: 'MK-42', payment_intent: 'pi_42', amount_total: amount, currency: 'cop', payment_status: status } },
})
function req(body: object, secret = SECRET) {
  const raw = JSON.stringify(body)
  const t = Math.floor(Date.now() / 1000)
  const sig = createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')
  return new NextRequest('http://localhost/api/webhooks/stripe', { method: 'POST', headers: { 'Content-Type': 'application/json', 'stripe-signature': `t=${t},v1=${sig}` }, body: raw })
}

beforeEach(() => {
  jest.clearAllMocks()
  mockResolve.mockResolvedValue({ provider: 'stripe', environment: 'test', credentials: { secret_key: 'sk_test_x', webhook_secret: SECRET }, settings: {}, source: 'instance' })
})

it('503 si Stripe no es la pasarela activa', async () => {
  mockResolve.mockResolvedValueOnce({ provider: 'bold', credentials: {}, settings: {} })
  expect((await POST(req(event()))).status).toBe(503)
})

it('401 con firma inválida y sin tocar la BD', async () => {
  expect((await POST(req(event(), 'whsec_otro'))).status).toBe(401)
  expect(mockFrom).not.toHaveBeenCalled()
})

it('pago aprobado: actualiza el pedido y descuenta stock', async () => {
  mockSingle
    .mockResolvedValueOnce({ data: { payment_status: 'pending', total: 250000 } })
    .mockResolvedValueOnce({ data: { order_number: 'MK-42', customer_email: 'a@x.co' }, error: null })
  const res = await POST(req(event()))
  expect(res.status).toBe(200)
  expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ payment_status: 'approved', status: 'processing', payment_id: 'pi_42' }))
  expect(mockApplyStock).toHaveBeenCalledWith('MK-42')
})

it('subpago: queda pendiente', async () => {
  mockSingle
    .mockResolvedValueOnce({ data: { payment_status: 'pending', total: 250000 } })
    .mockResolvedValueOnce({ data: { order_number: 'MK-42', customer_email: 'a@x.co' }, error: null })
  await POST(req(event('checkout.session.completed', 'paid', 100000)))
  expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ payment_status: 'pending' }))
  expect(mockApplyStock).not.toHaveBeenCalled()
})

it('un evento tardío (expired) no revierte un pedido ya aprobado', async () => {
  mockSingle.mockResolvedValueOnce({ data: { payment_status: 'approved', total: 250000 } })
  const res = await POST(req(event('checkout.session.expired')))
  expect((await res.json()).idempotent).toBe(true)
  expect(mockUpdate).not.toHaveBeenCalled()
})

it('eventos ajenos a Checkout se ignoran', async () => {
  const res = await POST(req({ id: 'evt_x', type: 'customer.created', data: { object: { object: 'customer' } } }))
  expect(res.status).toBe(200)
  expect(mockFrom).not.toHaveBeenCalled()
})
