/** HU-502 · devolver en tienda compras en línea (reglas puras). */
import { webReturnMethods, webReturnBlocked, webReturnCredit } from '../domain'

describe('webReturnMethods', () => {
  it('con pasarela que reembolsa por API: medio original (y saldo si hay cliente), nunca efectivo', () => {
    expect(webReturnMethods({ gatewayRefund: true, customerId: 'c1' })).toEqual(['original', 'store_credit'])
    expect(webReturnMethods({ gatewayRefund: true, customerId: null })).toEqual(['original'])
  })
  it('sin reembolso por pasarela: efectivo; saldo solo con cliente y en la moneda de la tienda', () => {
    expect(webReturnMethods({ gatewayRefund: false, customerId: 'c1' })).toEqual(['store_credit', 'cash'])
    expect(webReturnMethods({ gatewayRefund: false, customerId: 'c1', fxRate: 4000 })).toEqual(['cash'])
  })
})

describe('webReturnBlocked', () => {
  const ok = { channel: 'web', paymentStatus: 'approved', status: 'delivered', total: 100, refunded: 0 }
  it('permite un pedido web pagado', () => expect(webReturnBlocked(ok)).toBeNull())
  it('bloquea ventas de caja, cancelados, sin pago, reembolsados o sin saldo', () => {
    expect(webReturnBlocked({ ...ok, channel: 'pos' })).toMatch(/tiquete/)
    expect(webReturnBlocked({ ...ok, status: 'cancelled' })).toMatch(/cancelado/)
    expect(webReturnBlocked({ ...ok, paymentStatus: 'pending' })).toMatch(/pago/)
    expect(webReturnBlocked({ ...ok, paymentStatus: 'refunded' })).toMatch(/reembolsado/)
    expect(webReturnBlocked({ ...ok, refunded: 100 })).toMatch(/saldo/)
  })
})

describe('webReturnCredit', () => {
  const order = { lines: [{ variantId: 1, qty: 2, price: 50000 }, { variantId: 2, qty: 1, price: 20000 }], total: 132000, shipping: 12000, refunded: 0 }
  it('no devuelve el envío', () => {
    expect(webReturnCredit(order, [{ variantId: 1, qty: 2 }, { variantId: 2, qty: 1 }], 0)).toBe(120000)
  })
  it('prorratea el descuento del pedido', () => {
    // 120.000 en líneas con 25 % de descuento → 90.000 + 12.000 de envío = 102.000.
    expect(webReturnCredit({ ...order, total: 102000 }, [{ variantId: 1, qty: 1 }], 0)).toBe(37500)
  })
  it('no supera lo que queda por reembolsar ni las unidades compradas', () => {
    expect(webReturnCredit({ ...order, refunded: 105000 }, [{ variantId: 1, qty: 2 }], 0)).toBe(27000)
    expect(webReturnCredit(order, [{ variantId: 2, qty: 5 }], 0)).toBe(20000)
  })
})
