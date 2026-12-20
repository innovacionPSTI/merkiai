/** HU-196 · consumidores de eventos del panel. */
const mockDeliver = jest.fn()
const mockFind = jest.fn()
const mockResolve = jest.fn()
const mockAudit = jest.fn()
jest.mock('@merkiai/database', () => ({
  logAudit: (...a: unknown[]) => mockAudit(...a),
  findOrderByNumber: (...a: unknown[]) => mockFind(...a),
  resolveEmailConfig: (...a: unknown[]) => mockResolve(...a),
  deliverStorefrontEmail: (...a: unknown[]) => mockDeliver(...a),
  sendOrderConfirmation: jest.fn(),
}))
jest.mock('../admin-db', () => ({ getAdminDb: () => ({}) }))
jest.mock('../ai-index', () => ({ syncProductIndexNow: jest.fn(), embeddingsProvider: () => null }))

import { orderConfirmationEmail, orderLifecycleAudit } from '../domain-consumers'

const ev = (over: Record<string, unknown> = {}) => ({ id: 1, tenant_id: 't1', type: 'order.paid', aggregate_type: 'order', aggregate_id: 'MK-1', payload: { channel: 'web' }, correlation_id: null, attempts: 0, created_at: new Date(Date.now() - 600_000).toISOString(), ...over })
const ctx = { tenantId: 't1', correlationId: null }

beforeEach(() => { jest.clearAllMocks(); mockFind.mockResolvedValue({ data: { order_number: 'MK-1', customer_email: 'a@x.com', payment_status: 'approved' } }); mockResolve.mockResolvedValue({ apiKey: 'k', fromEmail: 'f@x.com', storeName: 'T', provider: 'resend', credentials: {} }); mockDeliver.mockResolvedValue('sent') })

describe('email.order_confirmed', () => {
  it('envía la confirmación de respaldo (idempotente por tipo + pedido)', async () => {
    await orderConfirmationEmail.handle(ev() as never, ctx)
    expect(mockDeliver).toHaveBeenCalledWith({}, expect.objectContaining({ type: 'order.confirmed', entity: 'MK-1', to: 'a@x.com' }), expect.any(Function))
  })
  it('aplaza si el pago es muy reciente (deja actuar al envío en línea)', async () => {
    await expect(orderConfirmationEmail.handle(ev({ created_at: new Date().toISOString() }) as never, ctx)).rejects.toThrow(/aplazado/)
    expect(mockDeliver).not.toHaveBeenCalled()
  })
  it('no actúa en ventas de caja, correos de mostrador o sin pago aprobado', async () => {
    await orderConfirmationEmail.handle(ev({ payload: { channel: 'pos' } }) as never, ctx)
    mockFind.mockResolvedValueOnce({ data: { order_number: 'MK-1', customer_email: 'mostrador@pos.invalid', payment_status: 'approved' } })
    await orderConfirmationEmail.handle(ev() as never, ctx)
    mockFind.mockResolvedValueOnce({ data: { order_number: 'MK-1', customer_email: 'a@x.com', payment_status: 'refunded' } })
    await orderConfirmationEmail.handle(ev() as never, ctx)
    expect(mockDeliver).not.toHaveBeenCalled()
  })
  it('un envío fallido se reintenta', async () => {
    mockDeliver.mockResolvedValue('failed')
    await expect(orderConfirmationEmail.handle(ev() as never, ctx)).rejects.toThrow(/no se pudo/)
  })
})

describe('audit.order_lifecycle', () => {
  it('registra el cambio de estado con su correlación', async () => {
    await orderLifecycleAudit.handle(ev({ type: 'order.status_changed', payload: { status: 'shipped', previous_status: 'processing' } }) as never, { tenantId: 't1', correlationId: 'req-9' })
    expect(mockAudit).toHaveBeenCalledWith({}, expect.objectContaining({ action: 'event.order.status_changed', summary: 'Cambio de estado: processing → shipped', metadata: expect.objectContaining({ correlationId: 'req-9' }) }))
  })
})
