/**
 * HU-142 · patrones de compra (puros): comprados juntos, embudo, abandono, tiempos, CSV y resumen.
 */
import { coPurchasePairs, productFunnel, cartAbandonment, computePurchasePatterns, patternsToCsv } from '../purchase-patterns'
import { patternsDigest, insightsTask } from '../../providers/ai/tasks'

const names = new Map([[1, 'Café'], [2, 'Taza'], [3, 'Filtro']])

it('comprados juntos: soporte, confianza y lift; mínimo de pedidos', () => {
  const pairs = coPurchasePairs([{ products: [1, 2] }, { products: [2, 1, 1] }, { products: [1, 3] }, { products: [2] }], names)
  expect(pairs).toEqual([{ a: 1, b: 2, nameA: 'Café', nameB: 'Taza', orders: 2, support: 0.5, confidenceAB: 0.67, lift: 0.89 }])
})

it('embudo y abandono por sesión', () => {
  const ev = (event: string, product_id: number, session_id: string) => ({ event, product_id, session_id, created_at: '2026-12-01T10:00:00Z' })
  const events = [ev('view', 1, 's1'), ev('view', 1, 's2'), ev('add_to_cart', 1, 's1'), ev('purchase', 1, 's1'), ev('add_to_cart', 2, 's2')]
  expect(productFunnel(events, names)[0]).toMatchObject({ productId: 1, views: 2, carts: 1, purchases: 1, viewToCart: 0.5, cartToPurchase: 1 })
  expect(cartAbandonment(events)).toEqual({ cartSessions: 2, abandonedSessions: 1, rate: 0.5 })
})

it('patrones completos: solo pedidos pagados; días, horas y semanas; CSV y digest', () => {
  const p = computePurchasePatterns({
    days: 30, names, events: [],
    productOfVariant: new Map([[10, 1], [20, 2]]),
    orders: [
      { created_at: '2026-12-01T15:00:00Z', payment_status: 'approved', items: [{ variant_id: 10 }, { variant_id: 20 }] },
      { created_at: '2026-12-01T15:30:00Z', payment_status: 'approved', items: [{ variant_id: 10 }, { variant_id: 20 }] },
      { created_at: '2026-12-02T09:00:00Z', status: 'cancelled', items: [{ variant_id: 10 }] },
      { created_at: '2026-12-02T09:00:00Z', payment_status: 'pending', items: [{ variant_id: 10 }] },
    ],
  })
  expect(p.orders).toBe(2)
  expect(p.byWeekday[2]).toBe(2) // martes
  expect(p.byHour[15]).toBe(2)
  expect(p.weekly).toEqual([{ week: '2026-W49', orders: 2 }])
  expect(p.coPurchases[0]).toMatchObject({ nameA: 'Café', nameB: 'Taza', orders: 2 })
  expect(patternsToCsv(p).split('\n')[1]).toBe('comprados_juntos,Café,Taza,2,1,1,1')
  const digest = JSON.parse(patternsDigest(p))
  expect(digest.pedidos).toBe(2)
  expect(JSON.stringify(digest)).not.toMatch(/@|session/)
  const task = insightsTask({ patterns: p, locale: 'es-CO' })
  expect(task.task).toBe('insights')
  expect(task.instructions).toMatch(/no inventes/)
})
