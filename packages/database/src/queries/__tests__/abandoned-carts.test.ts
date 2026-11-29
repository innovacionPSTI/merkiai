import { sanitizeCartItems, cartSubtotal, shouldRemind, cartItemsSummary, isValidCartEmail, newCartToken } from '../abandoned-carts'

describe('HU-109 · carrito abandonado (puras)', () => {
  it('sanitiza ítems del navegador: descarta inválidos, acota cantidades e imágenes', () => {
    const items = sanitizeCartItems([
      { variantId: 1, productName: 'Camiseta', variantLabel: 'M', price: 50000, qty: 2, imageUrl: 'https://cdn.example.com/a.jpg' },
      { variantId: 'x', productName: 'Malo', price: 1, qty: 1 },
      { variantId: 2, productName: '', price: 1, qty: 1 },
      { variantId: 3, productName: 'Gorra', price: 20000, qty: 5000, imageUrl: 'javascript:alert(1)' },
      'basura',
    ])
    expect(items).toHaveLength(2)
    expect(items[1]).toMatchObject({ variantId: 3, qty: 999, imageUrl: null })
    expect(sanitizeCartItems('no-array')).toEqual([])
  })

  it('subtotal y resumen', () => {
    const items = sanitizeCartItems([
      { variantId: 1, productName: 'A', price: 10, qty: 2 },
      { variantId: 2, productName: 'B', variantLabel: 'Rojo', price: 5, qty: 1 },
      { variantId: 3, productName: 'C', price: 1, qty: 1 },
      { variantId: 4, productName: 'D', price: 1, qty: 1 },
    ])
    expect(cartSubtotal(items)).toBe(27)
    expect(cartItemsSummary(items)).toBe('A (x2), B · Rojo, C y 1 más')
  })

  it('recuerda solo carritos abiertos, con ítems y vencidos', () => {
    const now = new Date('2026-11-22T12:00:00Z')
    const base = { items: [{ variantId: 1, productName: 'A', price: 1, qty: 1 }], lastActivityAt: '2026-11-22T07:00:00Z' }
    expect(shouldRemind({ ...base, status: 'open' }, 4, now)).toBe(true)
    expect(shouldRemind({ ...base, status: 'open' }, 6, now)).toBe(false)
    expect(shouldRemind({ ...base, status: 'reminded' }, 4, now)).toBe(false)
    expect(shouldRemind({ ...base, status: 'open', items: [] }, 4, now)).toBe(false)
  })

  it('valida correo y genera tokens opacos', () => {
    expect(isValidCartEmail('ana@correo.co')).toBe(true)
    expect(isValidCartEmail('no-correo')).toBe(false)
    const a = newCartToken(); const b = newCartToken()
    expect(a).not.toBe(b)
    expect(a).toMatch(/^[A-Za-z0-9_-]{30,}$/)
  })
})
