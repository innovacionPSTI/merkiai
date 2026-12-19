/** HU-508 · recepción y conteos desde la caja (reglas puras). */
import { mergeScanLines, validateStockLines, countAdjustments, MAX_STOCK_LINES } from '../domain'

describe('mergeScanLines', () => {
  it('suma los escaneos repetidos en orden de primera lectura y descarta basura', () => {
    expect(mergeScanLines([{ variantId: 2, qty: 1 }, { variantId: 1, qty: 3 }, { variantId: 2, qty: 2 }, { variantId: 0, qty: 5 }, { variantId: 3, qty: -1 }], 'qty'))
      .toEqual([{ variantId: 2, qty: 3 }, { variantId: 1, qty: 3 }])
  })
  it('acepta cero contado', () => {
    expect(mergeScanLines([{ variantId: 4, counted: 0 }], 'counted')).toEqual([{ variantId: 4, counted: 0 }])
  })
})

describe('validateStockLines', () => {
  it('exige productos y cantidades enteras', () => {
    expect(validateStockLines([], 'qty')).toMatch(/no hay/)
    expect(validateStockLines([{ variantId: 1, qty: 1.2345 }], 'qty')).toMatch(/cantidad/)
    expect(validateStockLines([{ variantId: 1, qty: 1.25 }], 'qty')).toBeNull()
    expect(validateStockLines([{ variantId: 1, qty: 0 }], 'qty')).toMatch(/cantidad/)
    expect(validateStockLines([{ variantId: 'x', qty: 1 }], 'qty')).toMatch(/producto/)
    expect(validateStockLines([{ variantId: 1, counted: 0 }], 'counted')).toBeNull()
    expect(validateStockLines([{ variantId: 1, qty: 4 }], 'qty')).toBeNull()
  })
  it('limita el tamaño del registro', () => {
    const many = Array.from({ length: MAX_STOCK_LINES + 1 }, (_, i) => ({ variantId: i + 1, qty: 1 }))
    expect(validateStockLines(many, 'qty')).toMatch(/máximo/)
  })
})

describe('countAdjustments', () => {
  it('calcula la diferencia contra lo esperado en la sede', () => {
    const out = countAdjustments([{ variantId: 1, counted: 7 }, { variantId: 2, counted: 3 }, { variantId: 1, counted: 1 }], [{ variantId: 1, expected: 10 }, { variantId: 2, expected: 3 }])
    expect(out).toEqual([
      { variantId: 1, counted: 8, expected: 10, diff: -2, skipped: false },
      { variantId: 2, counted: 3, expected: 3, diff: 0, skipped: false },
    ])
  })
  it('no ajusta variantes sin inventario por sede', () => {
    expect(countAdjustments([{ variantId: 9, counted: 4 }], [{ variantId: 9, expected: null }])).toEqual([{ variantId: 9, counted: 4, expected: null, diff: 0, skipped: true }])
    expect(countAdjustments([{ variantId: 8, counted: 4 }], [])[0].skipped).toBe(true)
  })
  it('un esperado negativo (vendido sin existencias) se corrige hacia arriba', () => {
    expect(countAdjustments([{ variantId: 1, counted: 2 }], [{ variantId: 1, expected: -3 }])[0].diff).toBe(5)
  })
})
