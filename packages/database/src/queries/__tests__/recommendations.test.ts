/**
 * HU-140 · recomendaciones: A/B estable, mezcla con porqué, arranque en frío y lift.
 */
import { recArm, rankRecommendations, recommendationLift, recommend } from '../recommendations'

it('grupo A/B estable por sesión y ~50/50', () => {
  expect(recArm('abc')).toBe(recArm('abc'))
  expect(recArm(null)).toBe('personal')
  const arms = Array.from({ length: 400 }, (_, i) => recArm(`sesion-${i}`))
  const personal = arms.filter((a) => a === 'personal').length
  expect(personal).toBeGreaterThan(150); expect(personal).toBeLessThan(250)
})

it('mezcla: co-compra > similar > categoría > popular; sin excluidos ni repetidos', () => {
  const r = rankRecommendations([
    { productId: 5, kind: 'popular', score: 9 },
    { productId: 6, kind: 'similar', becauseOf: 1, score: 8 },
    { productId: 5, kind: 'bought_together', becauseOf: 1, score: 2 },
    { productId: 1, kind: 'similar', score: 9 },
    { productId: 7, kind: 'same_category', becauseOf: 1, score: 8 },
  ], new Set([1]), 10)
  expect(r.map((x) => [x.productId, x.kind])).toEqual([[5, 'bought_together'], [6, 'similar'], [7, 'same_category']])
})

it('lift por grupo: sesiones con clic en recomendación y compras', () => {
  const e = (event: string, session_id: string, ref: string | null = null) => ({ event, session_id, ref })
  expect(recommendationLift([e('view', 'a', 'rec:personal'), e('purchase', 'a'), e('view', 'b', 'rec:personal'), e('view', 'c', 'rec:popular'), e('view', 'd')]))
    .toEqual({ personal: { sessions: 2, converted: 1, rate: 0.5 }, popular: { sessions: 1, converted: 0, rate: 0 } })
})

it('sin historial: populares (arranque en frío) y solo productos activos', async () => {
  const tables: Record<string, unknown[]> = {
    behavior_events: [],
    products: [{ id: 3, name: 'C', active: true }, { id: 4, name: 'D', active: false }],
  }
  const chain = (table: string) => {
    const c: Record<string, unknown> = {}
    for (const k of ['select', 'eq', 'in', 'gte', 'order', 'limit', 'is']) c[k] = () => c
    ;(c as { then: unknown }).then = (res: (v: unknown) => void) => res({ data: table === 'products' ? tables.products : [], error: null })
    return c
  }
  const db = { from: chain } as never
  const r = await recommend(db, 't1', { sessionId: null })
  expect(r.items.map((i) => i.productId)).toEqual([3])
  expect(r.items[0].reason.kind).toBe('popular')
})
