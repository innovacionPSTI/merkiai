import { refundableAmount, availableRefundMethods, validateRefundRequest, registerRefund, executeGatewayRefund } from '../refunds'
import { creditNoteSource, buildFiscalDocument, DEFAULT_FISCAL_SETTINGS } from '../einvoicing'
import { MercadoPagoGateway } from '../../providers/payment/MercadoPagoGateway'

describe('HU-107b · reglas', () => {
  it('disponible descuenta pendientes y exitosos, no fallidos', () => {
    expect(refundableAmount({ total: 100_000 }, [{ amount: 30_000, status: 'succeeded' }, { amount: 20_000, status: 'pending' }, { amount: 50_000, status: 'failed' }])).toBe(50_000)
    expect(refundableAmount({ total: 10 }, [{ amount: 20, status: 'succeeded' }])).toBe(0)
  })
  it('métodos según el pedido y la pasarela', () => {
    expect(availableRefundMethods({ total: 1, payment_method: 'mercadopago', payment_id: '123', customer_id: 'c' }, true)).toEqual(['gateway', 'store_credit', 'manual'])
    expect(availableRefundMethods({ total: 1, payment_method: 'wompi', payment_id: '123', customer_id: 'c' }, false)).toEqual(['store_credit', 'manual'])
    expect(availableRefundMethods({ total: 1, payment_method: 'mercadopago', payment_id: null, customer_id: null }, true)).toEqual(['manual'])
    expect(availableRefundMethods({ total: 1, customer_id: 'c', fx_rate: 0.00025 }, false)).toEqual(['manual'])
  })
  it('valida monto, método y motivo', () => {
    const m = ['store_credit', 'manual'] as const
    expect(validateRefundRequest({ amount: 0, method: 'manual', reason: 'talla' }, 100, [...m]).ok).toBe(false)
    expect(validateRefundRequest({ amount: 150, method: 'manual', reason: 'talla' }, 100, [...m]).ok).toBe(false)
    expect(validateRefundRequest({ amount: 50, method: 'gateway', reason: 'talla' }, 100, [...m]).ok).toBe(false)
    expect(validateRefundRequest({ amount: 50, method: 'manual', reason: '' }, 100, [...m]).ok).toBe(false)
    expect(validateRefundRequest({ amount: '49.999', method: 'manual', reason: 'Talla errada' }, 100, [...m])).toEqual({ ok: true, amount: 50, method: 'manual', reason: 'Talla errada' })
  })
})

describe('HU-107b · capa', () => {
  it('registro: traduce la RPC', async () => {
    const rpc = jest.fn()
      .mockResolvedValueOnce({ data: { ok: true, id: 9, status: 'succeeded' }, error: null })
      .mockResolvedValueOnce({ data: { ok: false, reason: 'amount', available: 10 }, error: null })
    const db = { rpc } as never
    const base = { tenantId: 't', orderId: 1, amount: 5, method: 'store_credit' as const, idempotencyKey: 'k1234567' }
    expect(await registerRefund(db, base)).toEqual({ ok: true, id: 9, status: 'succeeded' })
    expect(await registerRefund(db, base)).toEqual({ ok: false, reason: 'amount', available: 10 })
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_order: 1, p_method: 'store_credit', p_idempotency_key: 'k1234567' })
  })
  it('pasarela: éxito cierra, falla cierra con error, sin respuesta queda pendiente; sin soporte no hace nada', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: { ok: true }, error: null })
    const update = jest.fn(() => ({ eq: () => ({ eq: async () => ({ error: null }) }) }))
    const db = { rpc, from: () => ({ update }) } as never
    const refund = { id: 3, amount: 1000, currency: 'COP', idempotency_key: 'key-123456' }
    const gw = (r: unknown) => ({ name: 'mercadopago', refund: async () => r }) as never
    await executeGatewayRefund(db, 't', refund, '55', gw({ status: 'succeeded', providerRef: 'R1' }))
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_refund: 3, p_status: 'succeeded', p_provider_ref: 'R1' })
    await executeGatewayRefund(db, 't', refund, '55', gw({ status: 'failed', message: 'no' }))
    expect(rpc.mock.calls[1][1]).toMatchObject({ p_status: 'failed', p_error: 'no' })
    await executeGatewayRefund(db, 't', refund, '55', gw({ status: 'pending', providerRef: '' }))
    expect(update).toHaveBeenCalled()
    expect(await executeGatewayRefund(db, 't', refund, '55', { name: 'wompi' } as never)).toEqual({ status: 'unsupported' })
  })
  it('MercadoPago: envía monto y clave de idempotencia; mapea estados', async () => {
    const fetchMock = jest.spyOn(global, 'fetch' as never).mockResolvedValueOnce({ ok: true, json: async () => ({ id: 77, status: 'approved' }) } as never)
      .mockResolvedValueOnce({ ok: false, status: 400, json: async () => ({ message: 'invalid amount' }) } as never)
      .mockRejectedValueOnce(new Error('timeout') as never)
    const g = new MercadoPagoGateway({ accessToken: 'TEST-x' })
    const input = { paymentId: '123', amount: 1000, currency: 'COP', idempotencyKey: 'k-1' }
    expect(await g.refund(input)).toEqual({ status: 'succeeded', providerRef: '77' })
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toContain('/v1/payments/123/refunds')
    expect((init.headers as Record<string, string>)['X-Idempotency-Key']).toBe('k-1')
    expect(await g.refund(input)).toEqual({ status: 'failed', message: 'invalid amount' })
    expect(await g.refund(input)).toEqual({ status: 'pending', providerRef: '' })
    expect(await g.refund({ ...input, paymentId: '12;x' })).toMatchObject({ status: 'failed' })
    fetchMock.mockRestore()
  })
})

describe('HU-107b · nota crédito', () => {
  it('escala el pedido al monto reembolsado y referencia la factura', () => {
    const order = { id: 1, order_number: 'MK-1', created_at: '2026-12-01', total: 119_000, shipping_cost: 0, items: [{ product_name: 'Taza', qty: 1, price: 119_000 }] }
    expect(creditNoteSource(order, 200_000)).toBe(order)
    const src = creditNoteSource(order, 59_500)
    const settings = { ...DEFAULT_FISCAL_SETTINGS, legalName: 'T', taxId: '800197268', taxIdDv: '4' }
    const doc = buildFiscalDocument({ order: src, settings, docType: 'credit_note', numbering: { prefix: 'NC', number: 1 }, related: { fullNumber: 'FE10', cufe: 'abc', reason: 'Devolución' } })
    expect(doc).toMatchObject({ docType: 'credit_note', totals: { total: 59_500, tax: 9500 }, related: { fullNumber: 'FE10' } })
  })
})
