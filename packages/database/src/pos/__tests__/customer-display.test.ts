/** HU-513 · estado de la pantalla del cliente (puro). */
import { customerDisplayCart, MAX_DISPLAY_LINES } from '../domain'

const base = { storeName: 'Tienda', currency: 'COP', decimals: 0 }

describe('customerDisplayCart', () => {
  it('carrito vacío → espera', () => {
    expect(customerDisplayCart({ ...base, lines: [] })).toEqual({ phase: 'idle', ...base, locale: null })
  })
  it('muestra líneas, descuentos por separado y lo que se cobra', () => {
    const s = customerDisplayCart({ ...base, lines: [{ name: 'Camisa M', qty: 2, unitPrice: 50000 }, { name: 'Media', qty: 1, unitPrice: 10000 }],
      promotions: [{ name: '2x1 medias', amount: 0 }, { name: '10 % camisas', amount: 10000 }], coupon: { code: 'BIENVENIDA', amount: 5000 }, manualDiscount: 1000 })
    if (s.phase !== 'cart') throw new Error('fase')
    expect(s.lines[0]).toEqual({ name: 'Camisa M', qty: 2, price: 50000, total: 100000 })
    expect(s.subtotal).toBe(110000)
    expect(s.discounts.map((d) => d.label)).toEqual(['10 % camisas', 'BIENVENIDA', 'Descuento'])
    expect(s.total).toBe(94000)
    expect(s.due).toBe(94000)
  })
  it('el crédito de un cambio reduce lo que se cobra sin pasar de cero', () => {
    const s = customerDisplayCart({ ...base, lines: [{ name: 'A', qty: 1, unitPrice: 30000 }], credit: 50000 })
    if (s.phase !== 'cart') throw new Error('fase')
    expect(s.credit).toBe(30000)
    expect(s.due).toBe(0)
  })
  it('solo envía las últimas líneas', () => {
    const lines = Array.from({ length: MAX_DISPLAY_LINES + 5 }, (_, i) => ({ name: `P${i}`, qty: 1, unitPrice: 1 }))
    const s = customerDisplayCart({ ...base, lines })
    if (s.phase !== 'cart') throw new Error('fase')
    expect(s.lines).toHaveLength(MAX_DISPLAY_LINES)
    expect(s.lines.at(-1)!.name).toBe(`P${MAX_DISPLAY_LINES + 4}`)
    expect(s.subtotal).toBe(MAX_DISPLAY_LINES + 5)
  })
})
