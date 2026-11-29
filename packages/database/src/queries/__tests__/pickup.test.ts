import { locationCanFulfill } from '../pickup'

describe('HU-181 · disponibilidad por sede', () => {
  const avail = new Map([['10:1', 5], ['11:1', 1], ['10:2', 1], ['11:2', 3]])
  it('la sede cubre todo el carrito', () => {
    expect(locationCanFulfill([{ stock_item_id: 10, qty_base: 2 }, { stock_item_id: 11, qty_base: 1 }], avail, 1)).toBe(true)
  })
  it('falta un ítem en la sede → no', () => {
    expect(locationCanFulfill([{ stock_item_id: 10, qty_base: 2 }], avail, 2)).toBe(false)
    expect(locationCanFulfill([{ stock_item_id: 99, qty_base: 1 }], avail, 1)).toBe(false)
  })
  it('sin consumos de inventario no restringe', () => {
    expect(locationCanFulfill([], avail, 3)).toBe(true)
  })
})
