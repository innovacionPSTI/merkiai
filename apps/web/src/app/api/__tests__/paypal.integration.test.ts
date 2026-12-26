/**
 * @jest-environment node
 *
 * HU-108 · PayPal: webhook fail-closed y retorno que solo liquida con la referencia autenticada.
 */
import { NextRequest } from 'next/server'

const mockVerify = jest.fn()
const mockCapture = jest.fn()
const mockSettle = jest.fn(async () => ({ ok: true, approved: true }))
const mockResolve = jest.fn()
jest.mock('@/lib/machine-db', () => ({ getMachineDb: jest.fn(() => ({})) }))
jest.mock('@/lib/base-url', () => ({ canonicalSiteUrl: jest.fn(async () => 'https://tienda.co') }))
jest.mock('@/lib/tenant-context', () => ({ resolveTenant: jest.fn(async () => ({ tenantId: 't1' })) }))
jest.mock('@/lib/gateway-settlement', () => ({
  settleGatewayPayment: (...a: unknown[]) => mockSettle(...(a as [])),
  settleResponse: (r: object) => Response.json({ ok: true, ...r }),
}))
jest.mock('@merkiai/database', () => {
  const actual = jest.requireActual('@merkiai/database')
  class FakeGw { verifyWebhookAsync = mockVerify; captureOrder = mockCapture; extractWebhookData = actual.PayPalGateway.prototype.extractWebhookData; mapStatus = actual.PayPalGateway.mapRaw }
  return {
    PayPalGateway: FakeGw, isPayPalId: actual.isPayPalId, PAYPAL_SIGNATURE_HEADERS: actual.PAYPAL_SIGNATURE_HEADERS,
    resolveActivePayment: (...a: unknown[]) => mockResolve(...a),
    markWebhookEventProcessed: jest.fn(async () => ({ duplicate: false })),
    checkRateLimit: jest.fn(async () => ({ allowed: true })),
  }
})

import { POST as webhook } from '../webhooks/paypal/route'
import { GET as ret } from '../payments/paypal/return/route'

const active = { provider: 'paypal', credentials: { client_id: 'c', client_secret: 's', environment: 'sandbox', webhook_id: 'WH' }, settings: {} }
const hook = (body: object) => new NextRequest('http://localhost/api/webhooks/paypal', { method: 'POST', body: JSON.stringify(body) })

beforeEach(() => { jest.clearAllMocks(); mockResolve.mockResolvedValue(active) })

describe('webhook PayPal', () => {
  it('503 sin webhook_id configurado', async () => {
    mockResolve.mockResolvedValueOnce({ ...active, credentials: { ...active.credentials, webhook_id: '' } })
    expect((await webhook(hook({}))).status).toBe(503)
  })
  it('401 si PayPal no verifica la firma (no liquida)', async () => {
    mockVerify.mockResolvedValueOnce(false)
    expect((await webhook(hook({ event_type: 'PAYMENT.CAPTURE.COMPLETED' }))).status).toBe(401)
    expect(mockSettle).not.toHaveBeenCalled()
  })
  it('captura completada → liquida con el monto del evento verificado', async () => {
    mockVerify.mockResolvedValueOnce(true)
    await webhook(hook({ id: 'WH-1', event_type: 'PAYMENT.CAPTURE.COMPLETED', resource: { id: 'CAP1', status: 'COMPLETED', custom_id: 'MK-1', amount: { value: '10.00' } } }))
    expect(mockSettle).toHaveBeenCalledWith(expect.objectContaining({ provider: 'paypal', orderReference: 'MK-1', status: 'approved', paymentId: 'CAP1', amount: 10 }))
  })
  it('orden aprobada sin retorno → captura en servidor; referencia distinta no liquida', async () => {
    mockVerify.mockResolvedValue(true)
    mockCapture.mockResolvedValueOnce({ orderReference: 'MK-2', status: 'approved', captureId: 'CAP2', amount: 5 })
    const res = await webhook(hook({ id: 'WH-2', event_type: 'CHECKOUT.ORDER.APPROVED', resource: { id: 'ORD1', purchase_units: [{ custom_id: 'MK-1' }] } }))
    expect((await res.json()).warning).toBe('reference_mismatch')
    expect(mockSettle).not.toHaveBeenCalled()
  })
})

describe('retorno PayPal', () => {
  const get = (qs: string) => ret(new NextRequest(`http://localhost/api/payments/paypal/return?${qs}`))
  it('token inválido → confirmación con error, sin capturar', async () => {
    const res = await get('token=../x&order=MK-1')
    expect(res.headers.get('location')).toBe('https://tienda.co/checkout/confirmation?order=MK-1&status=error')
    expect(mockCapture).not.toHaveBeenCalled()
  })
  it('captura y liquida si la referencia autenticada coincide', async () => {
    mockCapture.mockResolvedValueOnce({ orderReference: 'MK-1', status: 'approved', captureId: 'CAP1', amount: 19.99 })
    const res = await get('token=ORD12345&order=MK-1')
    expect(mockSettle).toHaveBeenCalledWith(expect.objectContaining({ orderReference: 'MK-1', paymentId: 'CAP1', amount: 19.99 }))
    expect(res.headers.get('location')).toContain('status=success')
  })
  it('no liquida si PayPal devuelve otro pedido', async () => {
    mockCapture.mockResolvedValueOnce({ orderReference: 'MK-9', status: 'approved', captureId: 'CAP9', amount: 1 })
    const res = await get('token=ORD12345&order=MK-1')
    expect(mockSettle).not.toHaveBeenCalled()
    expect(res.headers.get('location')).toContain('status=error')
  })
})
