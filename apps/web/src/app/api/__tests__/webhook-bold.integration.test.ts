/**
 * @jest-environment node
 */
/**
 * Integration tests — POST /api/webhooks/bold
 *
 * Escenarios:
 *   - Bold no configurado (sin bold_api_key) → 503
 *   - Firma inválida → 401 (no toca BD)
 *   - SALE_APPROVED con firma válida → actualiza orden a approved/processing → 200
 *   - Idempotencia: pago ya aprobado + SALE_APPROVED → 200 sin re-procesar
 *   - extractWebhookData null → 200 ok
 *
 * Mocks: @merkiai/database (getPaymentConfig, getStoreConfig, createServerClient, BoldGateway),
 *        @/lib/email, @/lib/shipping/shipments
 */

import { NextRequest } from 'next/server'

// ── Mock del gateway (firma/extracción controladas por test) ──
const mockVerify = jest.fn()
const mockExtract = jest.fn()
const mockMap = jest.fn()

// ── Mock del cliente Supabase (select para idempotencia + update) ──
const mockSingle = jest.fn()
const mockFrom = jest.fn(() => ({
  select: jest.fn(() => ({ eq: jest.fn(() => ({ single: mockSingle })) })),
  update: jest.fn(() => ({ eq: jest.fn(() => ({ select: jest.fn(() => ({ single: mockSingle, maybeSingle: mockSingle })) })) })),
}))

// HU-227: los webhooks usan getMachineDb (RLS) en vez de createServerClient.
jest.mock('@/lib/machine-db', () => ({ getMachineDb: jest.fn(() => ({ from: mockFrom })) }))
jest.mock('@merkiai/database', () => ({
  // HU-439: funciones de datos reales sobre el cliente mock.
  ...(() => { const o = jest.requireActual('@merkiai/database'); const { findOrderByNumber, updateOrderByNumber, patchOrderByNumber, patchOrderById, findCustomerIdByStackId, findCustomerIdByEmail, findCustomerIdForUser, saveCheckoutAddressIfNew, getVariantPrices, getVariantPricesWithCategory, getBundlePrices, clearRedemptionIdempotency, listCustomerAddresses, clearDefaultAddress, insertCustomerAddress, customerOwnsAddress, updateCustomerAddress, deleteCustomerAddress, findReceivableDocumentForPayment, getDocumentBalance } = o; return { findOrderByNumber, updateOrderByNumber, patchOrderByNumber, patchOrderById, findCustomerIdByStackId, findCustomerIdByEmail, findCustomerIdForUser, saveCheckoutAddressIfNew, getVariantPrices, getVariantPricesWithCategory, getBundlePrices, clearRedemptionIdempotency, listCustomerAddresses, clearDefaultAddress, insertCustomerAddress, customerOwnsAddress, updateCustomerAddress, deleteCustomerAddress, findReceivableDocumentForPayment, getDocumentBalance } })(),
  createServerClient: jest.fn(() => ({ from: mockFrom })),
  getPaymentConfig: jest.fn(),
  resolveActivePayment: jest.fn(),
  resolveEmailConfig: jest.fn(),
  getStoreConfig: jest.fn(),
  applyStockForOrder: jest.fn(),
  recordEmail: jest.fn(),
  markWebhookEventProcessed: jest.fn(async () => ({ duplicate: false })),
  BoldGateway: jest.fn().mockImplementation(() => ({
    verifyWebhook: mockVerify,
    extractWebhookData: mockExtract,
    mapStatus: mockMap,
  })),
}))

jest.mock('@/lib/email', () => ({
  sendOrderConfirmation: jest.fn(),
  sendShippingNotification: jest.fn(),
  deliverStorefrontEmail: jest.fn(async (_db, _meta, send) => { try { await send() } catch { return 'failed' } return 'sent' }),
  buildEmailConfig: jest.fn((apiKey: string, fromEmail: string) => ({ apiKey, fromEmail })),
}))

jest.mock('@/lib/shipping/shipments', () => ({
  createShipmentForOrder: jest.fn().mockResolvedValue(null),
}))

jest.mock('@/lib/tenant-context', () => ({
  resolveTenant: jest.fn(async () => ({ tenantId: '00000000-0000-0000-0000-000000000001' })),
}))

import { getPaymentConfig, resolveActivePayment, getStoreConfig, resolveEmailConfig } from '@merkiai/database'
import { POST } from '../webhooks/bold/route'

const mockGetPaymentConfig = getPaymentConfig as jest.MockedFunction<typeof getPaymentConfig>
const mockResolveActivePayment = resolveActivePayment as jest.MockedFunction<typeof resolveActivePayment>
const mockGetStoreConfig = getStoreConfig as jest.MockedFunction<typeof getStoreConfig>
const mockResolveEmailConfig = resolveEmailConfig as jest.MockedFunction<typeof resolveEmailConfig>

const configWithBold = { id: 1, active_provider: 'bold', bold_api_key: 'bk', bold_secret_key: 'sk', bold_sandbox: false }

function makeRequest(body: object, signature = 'sig'): NextRequest {
  return new NextRequest('http://localhost/api/webhooks/bold', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-bold-signature': signature },
    body: JSON.stringify(body),
  })
}

const approvedEvent = { type: 'SALE_APPROVED', subject: 'TXN-1', data: { payment_id: 'PAY-1', metadata: { reference: 'ORD-0042' } } }

beforeEach(() => {
  jest.clearAllMocks()
  mockGetPaymentConfig.mockResolvedValue(configWithBold as never)
  mockResolveActivePayment.mockImplementation(async () => {
    const cfg = (await mockGetPaymentConfig(undefined as never, undefined as never)) as Record<string, unknown> | null
    if (!cfg?.bold_api_key) return null
    return { provider: 'bold', environment: 'test', credentials: { api_key: cfg.bold_api_key, secret_key: cfg.bold_secret_key }, settings: { sandbox: cfg.bold_sandbox ?? true }, source: 'legacy' } as never
  })
  mockGetStoreConfig.mockResolvedValue(null as never) // sin email para simplificar
  mockResolveEmailConfig.mockResolvedValue(null as never) // sin email por defecto
  mockMap.mockReturnValue('approved')
  mockExtract.mockReturnValue({ orderReference: 'ORD-0042', rawStatus: 'SALE_APPROVED', paymentId: 'PAY-1' })
})

describe('POST /api/webhooks/bold', () => {
  it('retorna 503 si Bold no está configurado (sin bold_api_key)', async () => {
    mockGetPaymentConfig.mockResolvedValueOnce({ id: 1, active_provider: 'none' } as never)
    const res = await POST(makeRequest(approvedEvent))
    expect(res.status).toBe(503)
  })

  it('retorna 401 si la firma es inválida', async () => {
    mockVerify.mockReturnValue(false)
    const res = await POST(makeRequest(approvedEvent))
    expect(res.status).toBe(401)
    expect(mockFrom).not.toHaveBeenCalled() // no toca BD
  })

  it('procesa SALE_APPROVED con firma válida y actualiza la orden', async () => {
    mockVerify.mockReturnValue(true)
    mockSingle
      .mockResolvedValueOnce({ data: { payment_status: 'pending' } }) // idempotency read
      .mockResolvedValueOnce({ data: { order_number: 'ORD-0042', customer_email: 'a@b.co' }, error: null }) // update

    const res = await POST(makeRequest(approvedEvent))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.ok).toBe(true)
  })

  it('es idempotente: pago ya aprobado + SALE_APPROVED responde 200 sin re-procesar', async () => {
    mockVerify.mockReturnValue(true)
    mockSingle.mockResolvedValueOnce({ data: { payment_status: 'approved' } }) // ya aprobado

    const res = await POST(makeRequest(approvedEvent))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.idempotent).toBe(true)
    // Solo se llamó al read de idempotencia; no al update
    expect(mockSingle).toHaveBeenCalledTimes(1)
  })

  it('responde 200 sin tocar BD si extractWebhookData devuelve null', async () => {
    mockVerify.mockReturnValue(true)
    mockExtract.mockReturnValue(null)

    const res = await POST(makeRequest({ foo: 'bar' }))
    expect(res.status).toBe(200)
    expect(mockFrom).not.toHaveBeenCalled()
  })
})
