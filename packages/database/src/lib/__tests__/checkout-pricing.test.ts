/** HU-164 · pipeline único del total (puro). */
import { preTaxTotals, finalizeTotals, pricingBreakdown } from '../checkout-pricing'

describe('preTaxTotals', () => {
  it('subtotal − promociones − VIP − cupón + envío', () => {
    const p = preTaxTotals({ subtotal: 100000, shipping: 8000, decimals: 0, discounts: {
      promotions: [{ promotion_id: 1, name: '10 %', amount: 10000 }], vip: 5000, coupon: { code: ' bienvenida ', amount: 15000 },
    } })
    expect(p).toMatchObject({ subtotal: 100000, promotions: 10000, vip: 5000, coupon: 15000, discount: 30000, shipping: 8000, taxable: 78000, couponCode: 'bienvenida' })
    expect(p.discountDetail).toEqual({ promotions: [{ promotion_id: 1, name: '10 %', amount: 10000 }], coupon: { code: 'bienvenida', amount: 15000 }, vip: 5000, manual: 0 })
  })
  it('los descuentos tienen tope en el subtotal y no se comen el envío', () => {
    const p = preTaxTotals({ subtotal: 20000, shipping: 8000, decimals: 0, discounts: { promotions: [{ promotion_id: 1, name: 'x', amount: 15000 }], coupon: { code: 'C', amount: 10000 } } })
    expect(p).toMatchObject({ promotions: 15000, coupon: 5000, discount: 20000, taxable: 8000 })
  })
  it('sin descuentos no hay detalle; ignora montos negativos o inválidos', () => {
    const p = preTaxTotals({ subtotal: 5000, shipping: -1, discounts: { vip: -3, coupon: { code: 'X', amount: NaN } } })
    expect(p).toMatchObject({ discount: 0, shipping: 0, taxable: 5000, discountDetail: null, couponCode: null })
  })
})

describe('finalizeTotals', () => {
  const pre = preTaxTotals({ subtotal: 100000, shipping: 0, decimals: 0 })
  it('impuesto incluido: el total no cambia; el valor guardado reduce lo que cobra la pasarela', () => {
    const f = finalizeTotals(pre, { tax: 15966, total: 100000 }, { giftCard: 30000, storeCredit: 10000 }, 0)
    expect(f).toMatchObject({ total: 100000, tax: 15966, giftCard: 30000, storeCredit: 10000, due: 60000 })
  })
  it('impuesto agregado y valor guardado con tope (primero la tarjeta)', () => {
    const f = finalizeTotals(pre, { tax: 19000, total: 119000 }, { giftCard: 100000, storeCredit: 50000 }, 0)
    expect(f).toMatchObject({ total: 119000, giftCard: 100000, storeCredit: 19000, due: 0 })
  })
})

describe('pricingBreakdown', () => {
  it('lista solo las filas que aplican, en el orden del pipeline', () => {
    const pre = preTaxTotals({ subtotal: 50000, shipping: 5000, decimals: 0, discounts: { coupon: { code: 'HOLA', amount: 5000 } } })
    const rows = pricingBreakdown(finalizeTotals(pre, { tax: 0, total: 50000 }, { storeCredit: 10000 }, 0))
    expect(rows.map((r) => r.key)).toEqual(['subtotal', 'coupon', 'shipping', 'total', 'store_credit', 'due'])
    expect(rows.find((r) => r.key === 'coupon')).toEqual({ key: 'coupon', label: 'Cupón HOLA', amount: -5000 })
    expect(rows.at(-1)!.amount).toBe(40000)
  })
})
