import { PayPalGateway, paypalAmount, isPayPalId, isPayPalCertUrl } from '../PayPalGateway'

const cfg = { clientId: 'cid', clientSecret: 'sec', environment: 'sandbox' as const, webhookId: 'WH123' }
const okJson = (data: unknown, status = 200) => ({ ok: status < 300, status, json: async () => data })

describe('HU-108 · PayPal · utilidades', () => {
  it('montos y validaciones', () => {
    expect(paypalAmount(1999, 'USD')).toBe('19.99')
    expect(paypalAmount(500000, 'JPY')).toBe('5000')
    expect(isPayPalId('5O190127TN364715T')).toBe(true)
    expect(isPayPalId('../x')).toBe(false)
    expect(isPayPalCertUrl('https://api.paypal.com/v1/notifications/certs/CERT-1')).toBe(true)
    expect(isPayPalCertUrl('https://evil.example.com/cert')).toBe(false)
    expect(isPayPalCertUrl('http://api.paypal.com/cert')).toBe(false)
  })
  it('lee el resultado autenticado de la captura', () => {
    const r = PayPalGateway.readResult({ status: 'COMPLETED', purchase_units: [{ custom_id: 'MK-1', payments: { captures: [{ id: 'CAP12345', status: 'COMPLETED', amount: { value: '19.99', currency_code: 'USD' } }] } }] })
    expect(r).toEqual({ orderReference: 'MK-1', status: 'approved', rawStatus: 'COMPLETED', captureId: 'CAP12345', amount: 19.99, currency: 'USD' })
    expect(PayPalGateway.mapRaw('DECLINED')).toBe('rejected')
    expect(PayPalGateway.mapRaw('PENDING')).toBe('pending')
  })
})

describe('HU-108 · PayPal · API', () => {
  const fetchMock = jest.fn()
  beforeEach(() => { fetchMock.mockReset(); global.fetch = fetchMock as never })

  it('crea la orden con referencia, monto y retorno a la tienda', async () => {
    fetchMock
      .mockResolvedValueOnce(okJson({ access_token: 'tok', expires_in: 3600 }))
      .mockResolvedValueOnce(okJson({ id: 'ORD12345', links: [{ rel: 'payer-action', href: 'https://www.sandbox.paypal.com/checkoutnow?token=ORD12345' }] }, 201))
    const gw = new PayPalGateway({ ...cfg, clientId: 'cid-create' })
    const url = await gw.createPaymentUrl({ orderNumber: 'MK-1', amountInCents: 1999, currency: 'USD', customerEmail: 'a@x.co', customerName: 'A', items: [], redirectUrl: 'https://t.co/checkout/confirmation?order=MK-1', webhookUrl: 'https://t.co/api/webhooks/paypal' })
    expect(url).toContain('checkoutnow')
    const [endpoint, init] = fetchMock.mock.calls[1]
    expect(endpoint).toBe('https://api-m.sandbox.paypal.com/v2/checkout/orders')
    expect(init.headers['PayPal-Request-Id']).toBe('create-MK-1')
    const body = JSON.parse(init.body)
    expect(body.purchase_units[0]).toMatchObject({ custom_id: 'MK-1', amount: { currency_code: 'USD', value: '19.99' } })
    expect(body.payment_source.paypal.experience_context.return_url).toBe('https://t.co/api/payments/paypal/return?order=MK-1')
  })
  it('rechaza referencias inválidas antes de llamar a PayPal', async () => {
    const gw = new PayPalGateway(cfg)
    await expect(gw.createPaymentUrl({ orderNumber: 'MK 1;', amountInCents: 1, currency: 'USD', customerEmail: '', customerName: '', items: [], redirectUrl: 'https://t.co', webhookUrl: 'https://t.co/x' })).rejects.toThrow(/inválida/)
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it('captura idempotente; si ya estaba capturada consulta la orden', async () => {
    const gw = new PayPalGateway({ ...cfg, clientId: 'cid-cap' })
    fetchMock
      .mockResolvedValueOnce(okJson({ access_token: 'tok', expires_in: 3600 }))
      .mockResolvedValueOnce(okJson({ details: [{ issue: 'ORDER_ALREADY_CAPTURED' }] }, 422))
      .mockResolvedValueOnce(okJson({ status: 'COMPLETED', purchase_units: [{ custom_id: 'MK-1', payments: { captures: [{ id: 'CAP12345', status: 'COMPLETED', amount: { value: '19.99', currency_code: 'USD' } }] } }] }))
    const r = await gw.captureOrder('ORD12345')
    expect(fetchMock.mock.calls[1][1].headers['PayPal-Request-Id']).toBe('capture-ORD12345')
    expect(r).toMatchObject({ status: 'approved', orderReference: 'MK-1', amount: 19.99 })
  })
  it('webhook: fail-closed sin webhook_id, sin cabeceras o con certificado ajeno; verificado por la API', async () => {
    const headers = { 'paypal-auth-algo': 'SHA256withRSA', 'paypal-cert-url': 'https://api.sandbox.paypal.com/certs/1', 'paypal-transmission-id': 't', 'paypal-transmission-sig': 's', 'paypal-transmission-time': '2026-12-26T00:00:00Z' }
    expect(await new PayPalGateway({ ...cfg, webhookId: undefined }).verifyWebhookAsync('{}', headers)).toBe(false)
    expect(await new PayPalGateway(cfg).verifyWebhookAsync('{}', { ...headers, 'paypal-transmission-sig': null })).toBe(false)
    expect(await new PayPalGateway(cfg).verifyWebhookAsync('{}', { ...headers, 'paypal-cert-url': 'https://evil.co/c' })).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
    const gw = new PayPalGateway({ ...cfg, clientId: 'cid-wh' })
    fetchMock.mockResolvedValueOnce(okJson({ access_token: 'tok', expires_in: 3600 })).mockResolvedValueOnce(okJson({ verification_status: 'SUCCESS' }))
    expect(await gw.verifyWebhookAsync('{"id":"WH-1"}', headers)).toBe(true)
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({ webhook_id: 'WH123', webhook_event: { id: 'WH-1' } })
    fetchMock.mockResolvedValueOnce(okJson({ verification_status: 'FAILURE' }))
    expect(await gw.verifyWebhookAsync('{"id":"WH-2"}', headers)).toBe(false)
    expect(gw.verifyWebhook()).toBe(false)
  })
  it('extrae eventos de captura y de orden aprobada', () => {
    const gw = new PayPalGateway(cfg)
    expect(gw.extractWebhookData({ event_type: 'PAYMENT.CAPTURE.COMPLETED', resource: { id: 'CAP1', status: 'COMPLETED', custom_id: 'MK-1', amount: { value: '10.00' } } })).toEqual({ orderReference: 'MK-1', rawStatus: 'COMPLETED', paymentId: 'CAP1', amountCop: 10 })
    expect(gw.extractWebhookData({ event_type: 'CHECKOUT.ORDER.APPROVED', resource: { id: 'ORD1', purchase_units: [{ custom_id: 'MK-1' }] } })).toEqual({ orderReference: 'MK-1', rawStatus: 'APPROVED', paymentId: 'ORD1' })
    expect(gw.extractWebhookData({ event_type: 'BILLING.PLAN.CREATED', resource: { id: 'X' } })).toBeNull()
  })
})
