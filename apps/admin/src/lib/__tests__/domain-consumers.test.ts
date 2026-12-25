/** HU-196 · consumidores de eventos del panel. */
const mockDeliver = jest.fn()
const mockFind = jest.fn()
const mockResolve = jest.fn()
const mockAudit = jest.fn()
const mockApply = jest.fn()
const mockRestore = jest.fn()
const mockSendMsg = jest.fn()
jest.mock('@merkiai/database', () => ({
  logAudit: (...a: unknown[]) => mockAudit(...a),
  findOrderByNumber: (...a: unknown[]) => mockFind(...a),
  resolveEmailConfig: (...a: unknown[]) => mockResolve(...a),
  deliverStorefrontEmail: (...a: unknown[]) => mockDeliver(...a),
  sendOrderConfirmation: jest.fn(),
  applyStockForOrder: (...a: unknown[]) => mockApply(...a),
  restoreStockForOrder: (...a: unknown[]) => mockRestore(...a),
  sendOrderMessage: (...a: unknown[]) => mockSendMsg(...a),
  orderMessageKindFor: jest.requireActual('../../../../../packages/database/src/providers/messaging').orderMessageKindFor,
  getStoreConfig: async () => ({ store_name: 'Café Sur' }),
}))
jest.mock('../admin-db', () => ({ getAdminDb: () => ({}) }))
const planFeatures: Record<string, boolean> = {}
jest.mock('../entitlements', () => ({
  getTenantEntitlements: async () => ({ entitlements: { features: planFeatures, limits: {} } }),
  featureAllowed: (e: { features?: Record<string, unknown> } | null, k: string) => e?.features?.[k] !== false,
  FEATURES: { MESSAGING: 'mensajeria' },
}))
jest.mock('../ai-index', () => ({ syncProductIndexNow: jest.fn(), embeddingsProvider: () => null }))

import { orderConfirmationEmail, orderLifecycleAudit, orderStockReconciliation, orderMessaging } from '../domain-consumers'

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

describe('inventory.order_stock (HU-196 F3)', () => {
  it('descuenta el inventario de un pedido web aprobado (respaldo idempotente)', async () => {
    mockFind.mockResolvedValue({ data: { order_number: 'MK-1', payment_method: 'wompi', payment_status: 'approved', status: 'processing' } })
    await orderStockReconciliation.handle(ev() as never, ctx)
    expect(mockApply).toHaveBeenCalledWith('MK-1')
    expect(mockRestore).not.toHaveBeenCalled()
  })
  it('no toca la caja, los pagos manuales ni pedidos sin aprobar', async () => {
    await orderStockReconciliation.handle(ev({ payload: { channel: 'pos' } }) as never, ctx)
    mockFind.mockResolvedValue({ data: { order_number: 'MK-1', payment_method: 'manual', payment_status: 'approved' } })
    await orderStockReconciliation.handle(ev() as never, ctx)
    mockFind.mockResolvedValue({ data: { order_number: 'MK-1', payment_method: 'bold', payment_status: 'rejected' } })
    await orderStockReconciliation.handle(ev() as never, ctx)
    expect(mockApply).not.toHaveBeenCalled()
  })
  it('repone al cancelar y omite otros cambios de estado', async () => {
    mockFind.mockResolvedValue({ data: { order_number: 'MK-1', payment_method: 'mercadopago', payment_status: 'approved', status: 'cancelled' } })
    await orderStockReconciliation.handle(ev({ type: 'order.status_changed', payload: { channel: 'web', status: 'shipped' } }) as never, ctx)
    expect(mockRestore).not.toHaveBeenCalled()
    await orderStockReconciliation.handle(ev({ type: 'order.status_changed', payload: { channel: 'web', status: 'cancelled' } }) as never, ctx)
    expect(mockRestore).toHaveBeenCalledWith('MK-1')
  })
})

describe('messaging.order_updates (HU-153)', () => {
  it('pago aprobado → aviso «paid» con el código del país del pedido', async () => {
    mockFind.mockResolvedValueOnce({ data: { order_number: 'MK-1', customer_phone: '5512345678', messaging_opt_in: true, shipping_addr: { country: 'MX' } } })
    await orderMessaging.handle(ev() as never, ctx)
    expect(mockSendMsg).toHaveBeenCalledWith({}, 't1', 'paid', expect.objectContaining({ order_number: 'MK-1' }), expect.objectContaining({ storeName: 'Café Sur', callingCode: '52' }))
  })
  it('enviado/entregado sí; otros estados y la caja no', async () => {
    await orderMessaging.handle(ev({ type: 'order.status_changed', payload: { status: 'shipped' } }) as never, ctx)
    expect(mockSendMsg).toHaveBeenLastCalledWith({}, 't1', 'shipped', expect.anything(), expect.anything())
    mockSendMsg.mockClear()
    await orderMessaging.handle(ev({ type: 'order.status_changed', payload: { status: 'processing' } }) as never, ctx)
    await orderMessaging.handle(ev({ payload: { channel: 'pos' } }) as never, ctx)
    expect(mockSendMsg).not.toHaveBeenCalled()
  })
  it('si el proveedor falla, el consumidor falla (se reintenta)', async () => {
    mockSendMsg.mockRejectedValueOnce(new Error('whatsapp 500'))
    await expect(orderMessaging.handle(ev() as never, ctx)).rejects.toThrow(/whatsapp/)
  })
  it('si el plan apaga «WhatsApp y SMS», no se envía nada', async () => {
    mockSendMsg.mockClear()
    planFeatures.mensajeria = false
    try {
      await orderMessaging.handle(ev() as never, ctx)
      expect(mockSendMsg).not.toHaveBeenCalled()
    } finally { delete planFeatures.mensajeria }
  })
})
