/** HU-503 · pedir a otra sede (reglas puras). */
import { validateAisle, aisleSources } from '../domain'

const ctx = { deviceLocationId: 1, hasCustomer: true }

describe('validateAisle', () => {
  it('sin pedido a otra sede no valida nada', () => expect(validateAisle(null, ctx)).toBeNull())
  it('retiro en tienda desde otra sede con cliente', () => {
    expect(validateAisle({ sourceLocationId: 2, method: 'pickup' }, ctx)).toBeNull()
  })
  it('rechaza misma sede, sin cliente, a crédito o método inválido', () => {
    expect(validateAisle({ sourceLocationId: 1, method: 'pickup' }, ctx)).toMatch(/otra/)
    expect(validateAisle({ sourceLocationId: 2, method: 'pickup' }, { ...ctx, hasCustomer: false })).toMatch(/cliente/)
    expect(validateAisle({ sourceLocationId: 2, method: 'pickup' }, { ...ctx, hasCredit: true })).toMatch(/crédito/)
    expect(validateAisle({ sourceLocationId: 2, method: 'drone' as never }, ctx)).toMatch(/recibe/)
  })
  it('envío exige dirección, ciudad y teléfono', () => {
    expect(validateAisle({ sourceLocationId: 2, method: 'shipping' }, ctx)).toMatch(/dirección/)
    expect(validateAisle({ sourceLocationId: 2, method: 'shipping', address: { address: 'Calle 1 # 2-3', city: 'Cali' }, phone: 'abc' }, ctx)).toMatch(/teléfono/)
    expect(validateAisle({ sourceLocationId: 2, method: 'shipping', address: { address: 'Calle 1 # 2-3', city: 'Cali' }, phone: '+57 300 000 0000' }, ctx)).toBeNull()
  })
})

describe('aisleSources', () => {
  const stock = [
    { variantId: 10, byLocation: [{ locationId: 1, name: 'Aquí', available: 0 }, { locationId: 2, name: 'Norte', available: 5 }, { locationId: 3, name: 'Bodega', available: 1 }] },
    { variantId: 11, byLocation: [{ locationId: 2, name: 'Norte', available: 0 }, { locationId: 3, name: 'Bodega', available: 9 }] },
    { variantId: 12, byLocation: [] },
  ]
  it('ordena por faltante y excluye la sede de la caja', () => {
    const r = aisleSources([{ variantId: 10, qty: 2 }, { variantId: 11, qty: 1 }, { variantId: 12, qty: 4 }], stock, 1)
    expect(r).toEqual([
      { locationId: 3, name: 'Bodega', covers: false, short: 1 },
      { locationId: 2, name: 'Norte', covers: false, short: 1 },
    ])
  })
  it('una sede que tiene todo va primero', () => {
    const r = aisleSources([{ variantId: 10, qty: 1 }, { variantId: 10, qty: 1 }], stock, 1)
    expect(r[0]).toEqual({ locationId: 2, name: 'Norte', covers: true, short: 0 })
    expect(r[1].covers).toBe(false)
  })
})
