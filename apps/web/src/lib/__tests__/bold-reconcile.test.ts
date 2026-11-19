/**
 * @jest-environment node
 */
/**
 * Unit tests — reconcileBoldOrder (HU-095)
 *
 * Verifica el guard (bold + pending), la idempotencia, y que el estado provenga
 * de la API de Bold (mockeada), nunca del cliente.
 */

const mockSingle = jest.fn()
// Encadenable: .eq(order_number).eq(tenant_id) — HU-227 filtra también por tenant.
const eqChain = (tail: Record<string, unknown>): Record<string, unknown> => {
  const c: Record<string, unknown> = { ...tail }
  c.eq = jest.fn(() => c)
  return c
}
const mockEqCalls: unknown[][] = []
const mockFrom = jest.fn(() => ({
  select: jest.fn(() => { const c = eqChain({ single: mockSingle }); const eq = c.eq as jest.Mock; c.eq = jest.fn((...a: unknown[]) => { mockEqCalls.push(a); return eq(...a) }); return c }),
  update: jest.fn(() => eqChain({ select: jest.fn(() => ({ single: mockSingle })) })),
}))
const mockQuery = jest.fn()

jest.mock('@/lib/machine-db', () => ({ getMachineDb: jest.fn(() => ({ from: mockFrom })) }))

jest.mock('@merkiai/database', () => ({
  // HU-439: funciones de datos reales sobre el cliente mock.
  ...(() => { const o = jest.requireActual('@merkiai/database'); const { findOrderByNumber, updateOrderByNumber, patchOrderByNumber, patchOrderById, findCustomerIdByStackId, findCustomerIdByEmail, findCustomerIdForUser, saveCheckoutAddressIfNew, getVariantPrices, getVariantPricesWithCategory, getBundlePrices, clearRedemptionIdempotency, listCustomerAddresses, clearDefaultAddress, insertCustomerAddress, customerOwnsAddress, updateCustomerAddress, deleteCustomerAddress, findReceivableDocumentForPayment, getDocumentBalance } = o; return { findOrderByNumber, updateOrderByNumber, patchOrderByNumber, patchOrderById, findCustomerIdByStackId, findCustomerIdByEmail, findCustomerIdForUser, saveCheckoutAddressIfNew, getVariantPrices, getVariantPricesWithCategory, getBundlePrices, clearRedemptionIdempotency, listCustomerAddresses, clearDefaultAddress, insertCustomerAddress, customerOwnsAddress, updateCustomerAddress, deleteCustomerAddress, findReceivableDocumentForPayment, getDocumentBalance } })(),
  getPaymentConfig: jest.fn(),
  resolveActivePayment: jest.fn(),
  resolveEmailConfig: jest.fn(),
  getStoreConfig: jest.fn(),
  applyStockForOrder: jest.fn(),
  recordEmail: jest.fn(),
  BoldGateway: jest.fn().mockImplementation(() => ({ queryStatusByReference: mockQuery })),
}))

jest.mock('@/lib/email', () => ({
  sendOrderConfirmation: jest.fn(),
  sendShippingNotification: jest.fn(),
  deliverStorefrontEmail: jest.fn(async (_db, _meta, send) => { try { await send() } catch { return 'failed' } return 'sent' }),
  buildEmailConfig: jest.fn(() => ({ apiKey: 'x', fromEmail: 'y' })),
}))

jest.mock('@/lib/shipping/shipments', () => ({
  createShipmentForOrder: jest.fn().mockResolvedValue(null),
}))

import { getPaymentConfig, resolveActivePayment, resolveEmailConfig, getStoreConfig } from '@merkiai/database'
import { reconcileBoldOrder } from '../bold-reconcile'

const mockGetPaymentConfig = getPaymentConfig as jest.MockedFunction<typeof getPaymentConfig>
const mockResolveActivePayment = resolveActivePayment as jest.MockedFunction<typeof resolveActivePayment>
const mockResolveEmailConfig = resolveEmailConfig as jest.MockedFunction<typeof resolveEmailConfig>
const mockGetStoreConfig = getStoreConfig as jest.MockedFunction<typeof getStoreConfig>

beforeEach(() => {
  jest.clearAllMocks()
  mockGetPaymentConfig.mockResolvedValue({ bold_api_key: 'k', bold_secret_key: 's', bold_sandbox: false } as never)
  mockResolveActivePayment.mockImplementation(async () => {
    const cfg = (await mockGetPaymentConfig(undefined as never, undefined as never)) as Record<string, unknown> | null
    if (!cfg?.bold_api_key) return null
    return { provider: 'bold', environment: 'test', credentials: { api_key: cfg.bold_api_key, secret_key: cfg.bold_secret_key }, settings: { sandbox: cfg.bold_sandbox ?? true }, source: 'legacy' } as never
  })
  mockGetStoreConfig.mockResolvedValue(null as never)
  mockResolveEmailConfig.mockResolvedValue(null as never)
})

describe('reconcileBoldOrder', () => {
  it('no aplica si el pedido no es Bold', async () => {
    mockSingle.mockResolvedValueOnce({ data: { payment_method: 'wompi', payment_status: 'pending' } })
    const r = await reconcileBoldOrder('ORD-0001', 't1')
    expect(r).toEqual({ ok: false, reason: 'not_bold' })
    expect(mockQuery).not.toHaveBeenCalled()
  })

  it('es idempotente si el pedido ya está aprobado (no consulta a Bold)', async () => {
    mockSingle.mockResolvedValueOnce({ data: { payment_method: 'bold', payment_status: 'approved' } })
    const r = await reconcileBoldOrder('ORD-0002', 't1')
    expect(r).toEqual({ ok: true, status: 'approved' })
    expect(mockQuery).not.toHaveBeenCalled()
  })

  it('actualiza a approved cuando Bold reporta el pago aprobado', async () => {
    mockSingle
      .mockResolvedValueOnce({ data: { payment_method: 'bold', payment_status: 'pending' } }) // read
      .mockResolvedValueOnce({ data: { order_number: 'ORD-0003' }, error: null })             // update
    mockQuery.mockResolvedValueOnce({ status: 'approved', rawStatus: 'SALE_APPROVED', paymentId: 'P1' })

    const r = await reconcileBoldOrder('ORD-0003', 't1')
    expect(r).toEqual({ ok: true, status: 'approved' })
    expect(mockQuery).toHaveBeenCalledWith('ORD-0003')
  })

  it('devuelve pending si Bold aún no tiene notificación', async () => {
    mockSingle.mockResolvedValueOnce({ data: { payment_method: 'bold', payment_status: 'pending' } })
    mockQuery.mockResolvedValueOnce(null)

    const r = await reconcileBoldOrder('ORD-0004', 't1')
    expect(r).toEqual({ ok: true, status: 'pending', reason: 'no_data' })
    // Solo el read; no hubo update
    expect(mockSingle).toHaveBeenCalledTimes(1)
  })

  it('responde not_configured si falta bold_api_key', async () => {
    mockSingle.mockResolvedValueOnce({ data: { payment_method: 'bold', payment_status: 'pending' } })
    mockGetPaymentConfig.mockResolvedValueOnce({} as never)

    const r = await reconcileBoldOrder('ORD-0005', 't1')
    expect(r).toEqual({ ok: false, reason: 'not_configured' })
    expect(mockQuery).not.toHaveBeenCalled()
  })
})

describe('reconcileBoldOrder · aislamiento por tenant (HU-227)', () => {
  it('busca el pedido filtrando también por el tenant del host', async () => {
    mockEqCalls.length = 0
    mockSingle.mockResolvedValueOnce({ data: null })
    expect(await reconcileBoldOrder('ORD-9999', 'tenant-a')).toEqual({ ok: false, reason: 'not_found' })
    expect(mockEqCalls).toContainEqual(['tenant_id', 'tenant-a'])
  })
})
