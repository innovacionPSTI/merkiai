/** @jest-environment jsdom */
import { track, ga4Payload, metaPayload, rememberPurchase, trackPurchaseOnce } from '../track'

describe('track (E22 · HU-330)', () => {
  afterEach(() => { delete (window as never as Record<string, unknown>).gtag; delete (window as never as Record<string, unknown>).fbq; sessionStorage.clear() })

  it('sin píxeles cargados (sin consentimiento) no hace nada', () => {
    expect(() => track('Lead')).not.toThrow()
  })

  it('traduce a eventos GA4 y Meta sin datos personales', () => {
    const gtag = jest.fn(); const fbq = jest.fn()
    Object.assign(window, { gtag, fbq })
    track('Purchase', { value: 100, currency: 'COP', transactionId: 'ORD-1', items: 2 })
    expect(gtag).toHaveBeenCalledWith('event', 'purchase', { value: 100, currency: 'COP', transaction_id: 'ORD-1' })
    expect(fbq).toHaveBeenCalledWith('track', 'Purchase', { value: 100, currency: 'COP', num_items: 2 }, { eventID: 'ORD-1' })
    expect(ga4Payload('Lead', { source: 'Contacto' })).toEqual({ lead_source: 'Contacto' })
    expect(metaPayload('Lead', { source: 'Contacto' })).toEqual({ content_name: 'Contacto' })
  })

  it('un píxel roto no rompe la tienda', () => {
    Object.assign(window, { gtag: () => { throw new Error('x') } })
    expect(() => track('Lead')).not.toThrow()
  })

  it('Purchase se dispara una sola vez y solo para el pedido recordado', () => {
    const gtag = jest.fn(); Object.assign(window, { gtag })
    rememberPurchase({ transactionId: 'ORD-1', value: 50, currency: 'COP' })
    expect(trackPurchaseOnce('ORD-2')).toBe(false)
    expect(trackPurchaseOnce('ORD-1')).toBe(true)
    expect(trackPurchaseOnce('ORD-1')).toBe(false)
    expect(gtag).toHaveBeenCalledTimes(1)
  })
})
