/**
 * @jest-environment node
 *
 * HU-107b · reembolsos de un pedido: permisos, estado de pago, validación,
 * ejecución por pasarela y auditoría.
 */
const mockAccess = jest.fn()
const mockState = jest.fn()
const mockRegister = jest.fn()
const mockExecute = jest.fn()
const mockAudit = jest.fn()
jest.mock('@/lib/refunds-context', () => ({ refundAccess: () => mockAccess(), refundState: () => mockState() }))
jest.mock('@merkiai/database', () => {
  const real = jest.requireActual('../../../../../../../../../../packages/database/src/queries/refunds')
  return {
    validateRefundRequest: real.validateRefundRequest,
    registerRefund: (...a: unknown[]) => mockRegister(...a),
    getOrderRefund: async () => ({ id: 5, amount: 1000, currency: 'COP', idempotency_key: 'k' }),
    executeGatewayRefund: (...a: unknown[]) => mockExecute(...a),
    logAudit: (...a: unknown[]) => mockAudit(...a),
  }
})
import { NextRequest } from 'next/server'
import { GET, POST } from '../route'

const params = Promise.resolve({ id: '7' })
const post = (b: unknown) => new NextRequest('http://localhost/x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
const state = (over: Record<string, unknown> = {}) => ({
  order: { id: 7, total: 100_000, currency: 'COP', payment_status: 'approved', payment_method: 'mercadopago', payment_id: '123' },
  refunds: [], gateway: { name: 'mercadopago', refund: jest.fn() }, methods: ['gateway', 'store_credit', 'manual'], available: 100_000, ...over,
})

beforeEach(() => {
  mockAccess.mockReset().mockResolvedValue({ user: { tenantId: 't1', email: 'a@b.co', role: 'admin' }, db: {} })
  mockState.mockReset().mockResolvedValue(state())
  mockRegister.mockReset(); mockExecute.mockReset(); mockAudit.mockReset().mockResolvedValue(undefined)
})

it('sin acceso o pedido inexistente', async () => {
  mockAccess.mockResolvedValueOnce({ status: 403, error: 'x' })
  expect((await GET(new NextRequest('http://localhost/x'), { params })).status).toBe(403)
  mockState.mockResolvedValueOnce(null)
  expect((await GET(new NextRequest('http://localhost/x'), { params })).status).toBe(404)
})

it('rechaza pedido no pagado, monto mayor, sin clave', async () => {
  mockState.mockResolvedValueOnce(state({ order: { ...state().order, payment_status: 'pending' } }))
  expect((await POST(post({ amount: 10, method: 'manual', reason: 'talla', key: 'abcdefgh1' }), { params })).status).toBe(400)
  expect((await POST(post({ amount: 200_000, method: 'manual', reason: 'talla', key: 'abcdefgh1' }), { params })).status).toBe(400)
  expect((await POST(post({ amount: 10, method: 'manual', reason: 'talla' }), { params })).status).toBe(400)
  expect(mockRegister).not.toHaveBeenCalled()
})

it('por pasarela: registra, ejecuta y audita', async () => {
  mockRegister.mockResolvedValueOnce({ ok: true, id: 5, status: 'pending' })
  mockExecute.mockResolvedValueOnce({ status: 'succeeded', providerRef: 'R1' })
  const r = await POST(post({ amount: 50_000, method: 'gateway', reason: 'Producto defectuoso', key: 'abcdefgh12' }), { params })
  expect(r.status).toBe(201)
  expect(await r.json()).toEqual({ id: 5, status: 'succeeded' })
  expect(mockRegister.mock.calls[0][1]).toMatchObject({ orderId: 7, amount: 50_000, method: 'gateway', idempotencyKey: 'abcdefgh12' })
  expect(mockExecute).toHaveBeenCalledTimes(1)
  expect(mockAudit.mock.calls[0][1]).toMatchObject({ action: 'refund.create' })
})

it('saldo a favor sin cliente: mensaje claro; reintento duplicado no re-ejecuta ni audita', async () => {
  mockRegister.mockResolvedValueOnce({ ok: false, reason: 'no_customer' })
  const bad = await POST(post({ amount: 10, method: 'store_credit', reason: 'talla', key: 'abcdefgh13' }), { params })
  expect((await bad.json()).error).toMatch(/cliente/)
  mockRegister.mockResolvedValueOnce({ ok: true, id: 5, status: 'pending', duplicate: true })
  await POST(post({ amount: 10, method: 'gateway', reason: 'talla', key: 'abcdefgh14' }), { params })
  expect(mockExecute).not.toHaveBeenCalled()
  expect(mockAudit).not.toHaveBeenCalled()
})
