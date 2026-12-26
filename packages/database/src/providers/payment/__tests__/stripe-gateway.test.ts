import { createHmac } from 'crypto'
import { StripeGateway, verifyStripeSignature, stripeMinorUnits, stripeMajorUnits, formEncode } from '../StripeGateway'

const SECRET = 'whsec_prueba'
const sign = (body: string, t: number, secret = SECRET) => `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`
const now = 1_766_700_000_000
const t = Math.floor(now / 1000)

describe('HU-108 · Stripe · firma del webhook', () => {
  const body = '{"id":"evt_1"}'
  it('acepta la firma válida (también con varias v1 por rotación)', () => {
    expect(verifyStripeSignature(body, sign(body, t), SECRET, now)).toBe(true)
    expect(verifyStripeSignature(body, `${sign(body, t, 'otra')},v1=${sign(body, t).split('v1=')[1]}`, SECRET, now)).toBe(true)
  })
  it('rechaza firma alterada, secreto distinto, fuera de tolerancia o sin cabecera', () => {
    expect(verifyStripeSignature(body + ' ', sign(body, t), SECRET, now)).toBe(false)
    expect(verifyStripeSignature(body, sign(body, t, 'otra'), SECRET, now)).toBe(false)
    expect(verifyStripeSignature(body, sign(body, t - 301), SECRET, now)).toBe(false)
    expect(verifyStripeSignature(body, null, SECRET, now)).toBe(false)
    expect(verifyStripeSignature(body, sign(body, t), '', now)).toBe(false)
  })
})

describe('HU-108 · Stripe · montos y formularios', () => {
  it('unidad mínima según la moneda', () => {
    expect(stripeMinorUnits(2500000, 'COP')).toBe(2500000)
    expect(stripeMinorUnits(1999, 'usd')).toBe(1999)
    expect(stripeMinorUnits(500000, 'CLP')).toBe(5000)
    expect(stripeMajorUnits(1999, 'usd')).toBe(19.99)
    expect(stripeMajorUnits(5000, 'clp')).toBe(5000)
  })
  it('form-encode con corchetes y sin vacíos', () => {
    expect(formEncode({ 'line_items[0][quantity]': 1, vacio: '', nulo: null, ref: 'MK-1 & 2' })).toBe('line_items%5B0%5D%5Bquantity%5D=1&ref=MK-1%20%26%202')
  })
})

describe('HU-108 · Stripe · gateway', () => {
  const gw = new StripeGateway({ secretKey: 'sk_test_x', webhookSecret: SECRET })
  const fetchMock = jest.fn()
  beforeEach(() => { fetchMock.mockReset(); global.fetch = fetchMock as never })

  it('crea la sesión de Checkout con el pedido y devuelve la URL', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ url: 'https://checkout.stripe.com/c/pay/cs_test_1' }) })
    const url = await gw.createPaymentUrl({ orderNumber: 'MK-1', amountInCents: 1999, currency: 'USD', customerEmail: 'a@x.co', customerName: 'Ana', items: [], redirectUrl: 'https://t.co/checkout/confirmation?order=MK-1', webhookUrl: 'https://t.co/api/webhooks/stripe', locale: 'es-CO' })
    expect(url).toBe('https://checkout.stripe.com/c/pay/cs_test_1')
    const [endpoint, init] = fetchMock.mock.calls[0]
    expect(endpoint).toBe('https://api.stripe.com/v1/checkout/sessions')
    expect(init.headers.Authorization).toBe('Bearer sk_test_x')
    expect(init.headers['Idempotency-Key']).toBe('checkout-MK-1')
    const params = new URLSearchParams(init.body)
    expect(params.get('client_reference_id')).toBe('MK-1')
    expect(params.get('line_items[0][price_data][unit_amount]')).toBe('1999')
    expect(params.get('line_items[0][price_data][currency]')).toBe('usd')
    expect(params.get('locale')).toBe('es')
    expect(params.get('success_url')).toBe('https://t.co/checkout/confirmation?order=MK-1&status=success')
  })
  it('falla con mensaje claro si Stripe rechaza', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 400, json: async () => ({ error: { message: 'Invalid currency' } }) })
    await expect(gw.createPaymentUrl({ orderNumber: 'MK-1', amountInCents: 1, currency: 'XXX', customerEmail: 'a@x.co', customerName: 'A', items: [], redirectUrl: 'https://t.co/x', webhookUrl: '' })).rejects.toThrow(/Invalid currency/)
  })
  it('extrae y mapea los eventos de la sesión', () => {
    const ev = (type: string, extra: Record<string, unknown> = {}) => ({ id: 'evt', type, data: { object: { object: 'checkout.session', client_reference_id: 'MK-1', payment_intent: 'pi_1', amount_total: 1999, currency: 'usd', payment_status: 'paid', ...extra } } })
    const d = gw.extractWebhookData(JSON.stringify(ev('checkout.session.completed')))
    expect(d).toEqual({ orderReference: 'MK-1', rawStatus: 'paid', paymentId: 'pi_1', amountCop: 19.99 })
    expect(gw.mapStatus(d!.rawStatus)).toBe('approved')
    expect(gw.mapStatus(gw.extractWebhookData(ev('checkout.session.completed', { payment_status: 'unpaid' }))!.rawStatus)).toBe('pending')
    expect(gw.mapStatus(gw.extractWebhookData(ev('checkout.session.async_payment_failed'))!.rawStatus)).toBe('rejected')
    expect(gw.mapStatus(gw.extractWebhookData(ev('checkout.session.expired'))!.rawStatus)).toBe('rejected')
    expect(gw.extractWebhookData(ev('payment_intent.created'))).toBeNull()
    expect(gw.extractWebhookData('no-json')).toBeNull()
  })
  it('reembolso con idempotencia; rechaza ids inválidos', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ id: 're_1', status: 'succeeded' }) })
    expect(await gw.refund!({ paymentId: 'pi_1', amount: 10.5, currency: 'USD', idempotencyKey: 'rf-1' })).toEqual({ status: 'succeeded', providerRef: 're_1' })
    const [, init] = fetchMock.mock.calls[0]
    expect(init.headers['Idempotency-Key']).toBe('rf-1')
    expect(new URLSearchParams(init.body).get('amount')).toBe('1050')
    expect((await gw.refund!({ paymentId: '../x', amount: 1, currency: 'USD', idempotencyKey: 'k' })).status).toBe('failed')
  })
})
