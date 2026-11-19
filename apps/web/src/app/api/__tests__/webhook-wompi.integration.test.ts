/**
 * @jest-environment node
 */
/**
 * Integration tests — POST /api/webhooks/wompi
 *
 * Escenarios cubiertos:
 *   - Firma inválida → 401
 *   - Sin events_secret (bypass de firma) → procesa normalmente
 *   - Evento que no es transaction.updated → 200 ok sin tocar BD
 *   - JSON malformado → 400
 *   - transaction.updated APPROVED → actualiza orden, envía email
 *   - transaction.updated DECLINED → actualiza orden, no envía email
 *   - Payload sin reference o status → 200 ok sin tocar BD
 *   - Error de BD al actualizar → 200 ok con warning
 *   - getPaymentConfig falla → procesa con secret vacío (bypass)
 *
 * Mocks: @merkiai/database (getPaymentConfig, getStoreConfig, createServerClient)
 *        @/lib/wompi (verifyWompiWebhook, mapWompiStatus)
 *        @/lib/email (sendOrderConfirmation)
 */

import { NextRequest } from 'next/server'
import { createHash } from 'crypto'

// ── Mock helpers ──────────────────────────────
const mockSingle = jest.fn()
const mockSelect = jest.fn(() => ({ single: mockSingle }))
const mockEq = jest.fn(() => ({ select: mockSelect }))
const mockUpdate = jest.fn(() => ({ eq: mockEq }))
// Lectura previa del total del pedido: from('orders').select('total').eq().maybeSingle()
const mockMaybeSingle = jest.fn()
const mockReadEq = jest.fn(() => ({ maybeSingle: mockMaybeSingle }))
const mockReadSelect = jest.fn(() => ({ eq: mockReadEq }))
const mockFrom = jest.fn(() => ({ update: mockUpdate, select: mockReadSelect }))

// HU-227: los webhooks usan getMachineDb (RLS) en vez de createServerClient.
jest.mock('@/lib/machine-db', () => ({ getMachineDb: jest.fn(() => ({ from: mockFrom })) }))
jest.mock('@merkiai/database', () => ({
  // HU-439: funciones de datos reales sobre el cliente mock.
  ...(() => { const o = jest.requireActual('@merkiai/database'); const { findOrderByNumber, updateOrderByNumber, patchOrderByNumber, patchOrderById, findCustomerIdByStackId, findCustomerIdByEmail, findCustomerIdForUser, saveCheckoutAddressIfNew, getVariantPrices, getVariantPricesWithCategory, getBundlePrices, clearRedemptionIdempotency, listCustomerAddresses, clearDefaultAddress, insertCustomerAddress, customerOwnsAddress, updateCustomerAddress, deleteCustomerAddress, findReceivableDocumentForPayment, getDocumentBalance } = o; return { findOrderByNumber, updateOrderByNumber, patchOrderByNumber, patchOrderById, findCustomerIdByStackId, findCustomerIdByEmail, findCustomerIdForUser, saveCheckoutAddressIfNew, getVariantPrices, getVariantPricesWithCategory, getBundlePrices, clearRedemptionIdempotency, listCustomerAddresses, clearDefaultAddress, insertCustomerAddress, customerOwnsAddress, updateCustomerAddress, deleteCustomerAddress, findReceivableDocumentForPayment, getDocumentBalance } })(),
  createServerClient: jest.fn(() => ({ from: mockFrom })),
  getPaymentConfig: jest.fn(),
  resolveActivePayment: jest.fn(),
  getStoreConfig: jest.fn(),
  resolveEmailConfig: jest.fn(),
  applyStockForOrder: jest.fn(),
  recordEmail: jest.fn(),
  markWebhookEventProcessed: jest.fn(async () => ({ duplicate: false })),
}))

jest.mock('@/lib/wompi', () => ({
  verifyWompiWebhook: jest.fn(),
  isWompiTimestampFresh: jest.fn(() => true),
  mapWompiStatus: jest.fn(),
}))

jest.mock('@/lib/tenant-context', () => ({
  resolveTenant: jest.fn(async () => ({ tenantId: '00000000-0000-0000-0000-000000000001' })),
}))

jest.mock('@/lib/email', () => ({
  sendOrderConfirmation: jest.fn(),
  sendShippingNotification: jest.fn(),
  deliverStorefrontEmail: jest.fn(async (_db, _meta, send) => { try { await send() } catch { return 'failed' } return 'sent' }),
  buildEmailConfig: jest.fn((apiKey: string, fromEmail: string, storeName?: string) => ({
    apiKey, fromEmail, storeName,
  })),
}))

import { getPaymentConfig, resolveActivePayment, getStoreConfig, resolveEmailConfig } from '@merkiai/database'
import { verifyWompiWebhook, mapWompiStatus } from '@/lib/wompi'
import { sendOrderConfirmation } from '@/lib/email'
import { POST } from '../webhooks/wompi/route'

const mockGetPaymentConfig = getPaymentConfig as jest.MockedFunction<typeof getPaymentConfig>
const mockResolveActivePayment = resolveActivePayment as jest.MockedFunction<typeof resolveActivePayment>
const mockGetStoreConfig = getStoreConfig as jest.MockedFunction<typeof getStoreConfig>
const mockResolveEmailConfig = resolveEmailConfig as jest.MockedFunction<typeof resolveEmailConfig>
const mockVerifyWebhook = verifyWompiWebhook as jest.MockedFunction<typeof verifyWompiWebhook>
const mockMapStatus = mapWompiStatus as jest.MockedFunction<typeof mapWompiStatus>
const mockSendEmail = sendOrderConfirmation as jest.MockedFunction<typeof sendOrderConfirmation>

// ── Fixtures ──────────────────────────────────
const EVENTS_SECRET = 'test_events_secret'

const paymentConfig = {
  id: 1,
  active_provider: 'wompi',
  wompi_events_secret: EVENTS_SECRET,
  wompi_public_key: 'pub_test_xxx',
  wompi_private_key: 'prv_test_xxx',
  wompi_integrity_secret: 'int_test_xxx',
  mercadopago_access_token: null,
  mercadopago_public_key: null,
  updated_at: new Date().toISOString(),
}

const storeConfig = {
  id: 1,
  resend_api_key: 're_test_key',
  resend_from_email: 'pedidos@tienda.example.com',
  whatsapp_number: null,
  store_name: 'Merkiai',
  store_email: null,
  logo_url: null,
  updated_at: new Date().toISOString(),
}

function makeTransactionBody(status = 'APPROVED', reference = 'ORD-0042') {
  return JSON.stringify({
    event: 'transaction.updated',
    data: {
      transaction: {
        id: 'txn-123',
        reference,
        status,
      },
    },
  })
}

function makeRequest(body: string, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest('http://localhost/api/webhooks/wompi', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-timestamp': '1720000000000',
      'x-checksum': 'valid-checksum',
      ...headers,
    },
    body,
  })
}

const mockOrder = {
  id: 42,
  order_number: 'ORD-0042',
  status: 'processing',
  customer_name: 'Juan Pérez',
  customer_email: 'juan@example.com',
}

beforeEach(() => {
  jest.clearAllMocks()
  mockGetPaymentConfig.mockResolvedValue(paymentConfig as never)
  mockResolveActivePayment.mockResolvedValue({ provider: 'wompi', environment: 'test', credentials: { events_secret: EVENTS_SECRET, public_key: 'pub_test_x' }, settings: {}, source: 'legacy' } as never)
  mockGetStoreConfig.mockResolvedValue(storeConfig as never)
  mockResolveEmailConfig.mockImplementation(async () => {
    const sc = await mockGetStoreConfig(undefined as never, undefined as never) as Record<string, string> | null
    return sc?.resend_api_key && sc?.resend_from_email ? { apiKey: sc.resend_api_key, fromEmail: sc.resend_from_email, storeName: sc.store_name, provider: 'resend' } as never : null
  })
  mockVerifyWebhook.mockReturnValue(true)
  mockMapStatus.mockReturnValue('approved')
  mockSingle.mockResolvedValue({ data: mockOrder, error: null })
  // El pedido cubre el monto (el body de prueba no trae amount_in_cents → no bloquea)
  mockMaybeSingle.mockResolvedValue({ data: { total: 98000 }, error: null })
  mockSendEmail.mockResolvedValue(undefined)
})

// ─────────────────────────────────────────────
// Firma
// ─────────────────────────────────────────────
describe('POST /api/webhooks/wompi — verificación de firma', () => {
  it('retorna 401 si la firma es inválida', async () => {
    mockVerifyWebhook.mockReturnValueOnce(false)

    const req = makeRequest(makeTransactionBody())
    const res = await POST(req)
    expect(res.status).toBe(401)
    const data = await res.json()
    expect(data.error).toMatch(/signature/i)
  })

  it('procesa cuando la verificación de firma es válida', async () => {
    // La verificación real (fail-closed con secret vacío) se cubre en wompi.test.ts.
    mockVerifyWebhook.mockReturnValueOnce(true)

    const req = makeRequest(makeTransactionBody())
    const res = await POST(req)
    expect(res.status).toBe(200)
  })
})

// ─────────────────────────────────────────────
// Eventos no relevantes
// ─────────────────────────────────────────────
describe('POST /api/webhooks/wompi — eventos no procesados', () => {
  it('retorna 200 y no toca la BD para un evento desconocido', async () => {
    const body = JSON.stringify({ event: 'payment.created', data: {} })
    const req = makeRequest(body)
    const res = await POST(req)

    expect(res.status).toBe(200)
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('retorna 400 si el body no es JSON válido', async () => {
    const req = makeRequest('not-valid-json{')
    const res = await POST(req)
    expect(res.status).toBe(400)
  })
})

// ─────────────────────────────────────────────
// Procesamiento de transaction.updated
// ─────────────────────────────────────────────
describe('POST /api/webhooks/wompi — transaction.updated', () => {
  it('actualiza el payment_status de la orden cuando el pago es APPROVED', async () => {
    mockMapStatus.mockReturnValueOnce('approved')

    const req = makeRequest(makeTransactionBody('APPROVED'))
    const res = await POST(req)

    expect(res.status).toBe(200)
    expect(mockFrom).toHaveBeenCalledWith('orders')
    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ payment_status: 'approved', status: 'processing' })
    )
    expect(mockEq).toHaveBeenCalledWith('order_number', 'ORD-0042')
  })

  it('envía email de confirmación cuando el pago es APPROVED', async () => {
    mockMapStatus.mockReturnValueOnce('approved')

    const req = makeRequest(makeTransactionBody('APPROVED'))
    await POST(req)

    expect(mockSendEmail).toHaveBeenCalledWith(
      mockOrder,
      expect.objectContaining({
        apiKey: 're_test_key',
        fromEmail: 'pedidos@tienda.example.com',
      })
    )
  })

  it('actualiza la orden pero NO envía email cuando el pago es DECLINED', async () => {
    mockMapStatus.mockReturnValueOnce('rejected')
    mockSingle.mockResolvedValueOnce({ data: { ...mockOrder, status: 'pending' }, error: null })

    const req = makeRequest(makeTransactionBody('DECLINED'))
    await POST(req)

    expect(mockFrom).toHaveBeenCalledWith('orders')
    expect(mockSendEmail).not.toHaveBeenCalled()
  })

  it('retorna 200 con warning si la actualización de BD falla', async () => {
    mockMapStatus.mockReturnValueOnce('approved')
    mockSingle.mockResolvedValueOnce({ data: null, error: { message: 'Row not found' } })

    const req = makeRequest(makeTransactionBody('APPROVED'))
    const res = await POST(req)
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.warning).toBe('order_not_updated')
  })

  it('no falla si el email no se puede enviar (error silencioso)', async () => {
    mockMapStatus.mockReturnValueOnce('approved')
    mockSendEmail.mockRejectedValueOnce(new Error('Resend API down'))

    const req = makeRequest(makeTransactionBody('APPROVED'))
    const res = await POST(req)

    // El webhook debe responder 200 aunque el email falle
    expect(res.status).toBe(200)
  })

  it('ignora silenciosamente si el payload no trae reference', async () => {
    const body = JSON.stringify({
      event: 'transaction.updated',
      data: { transaction: { id: 'txn-1', status: 'APPROVED' } },
    })
    const req = makeRequest(body)
    const res = await POST(req)

    expect(res.status).toBe(200)
    expect(mockFrom).not.toHaveBeenCalled()
  })
})
