import { segmentPercentile, scopeShare, scoreAudience, proposeRuleSegments, affinityAudience, buildSegmentSuggestions } from '../segment-suggest'
import type { CustomerStats } from '../segments'
import type { AffinityProfile } from '../affinity-clusters'

const now = new Date('2026-12-24T12:00:00Z')
const daysAgo = (d: number) => new Date(now.getTime() - d * 86400_000).toISOString()

// 20 clientes: c0..c19. Los primeros 8 compran mucho y reciente; 6 compran ropa (cat 1) casi solo.
const stats: CustomerStats[] = Array.from({ length: 20 }, (_, i) => ({
  customer_id: `c${i}`, orders: i < 8 ? 5 + i : 1, total: i < 8 ? 500_000 + i * 100_000 : 50_000, last_order_at: daysAgo(i < 8 ? 10 : 200),
}))
const profiles: AffinityProfile[] = stats.map((s, i) => ({
  customerId: s.customer_id, orders: s.orders, spend: s.total, lastOrderAt: s.last_order_at,
  categories: i >= 10 && i < 16 ? { 1: 9, 2: 1 } : { 2: 5, 3: 5 },
}))

describe('HU-295 · sugerir audiencia de campaña', () => {
  it('percentil y parte del interés en el alcance', () => {
    expect(segmentPercentile([1, 2, 3, 4, 5], 0.5)).toBe(3)
    expect(segmentPercentile([], 0.9)).toBe(0)
    expect(scopeShare(profiles[10], new Set([1]))).toBeCloseTo(0.9)
    expect(scopeShare(profiles[0], new Set([1]))).toBe(0)
    expect(scopeShare(undefined, new Set([1]))).toBe(0)
  })
  it('puntaje: afinidad con el alcance + actividad reciente', () => {
    const ctx = { profiles: new Map(profiles.map((p) => [p.customerId, p])), stats: new Map(stats.map((s) => [s.customer_id, s])), scope: new Set([1]), now }
    const ropa = scoreAudience(['c10', 'c11', 'c12'], ctx)
    const vip = scoreAudience(['c0', 'c1', 'c2'], ctx)
    expect(ropa.affinityPct).toBe(90)
    expect(vip.activePct).toBe(100)
    expect(ropa.score).toBeGreaterThan(vip.score)
    expect(scoreAudience(['c0'], { ...ctx, scope: new Set() }).score).toBe(100) // sin alcance: solo actividad
  })
  it('propone reglas a partir de la distribución real, sin duplicar audiencias', () => {
    const p = proposeRuleSegments(stats, now)
    expect(p.map((x) => x.key)).toContain('rules:recurrent-high')
    expect(p.find((x) => x.key === 'rules:recurrent-high')!.rules.min_orders).toBeGreaterThanOrEqual(2)
    expect(new Set(p.map((x) => x.key)).size).toBe(p.length)
    expect(proposeRuleSegments(stats.slice(0, 3), now)).toEqual([])
  })
  it('audiencia por afinidad con el alcance', () => {
    expect(affinityAudience(profiles, new Set([1])).sort()).toEqual(['c10', 'c11', 'c12', 'c13', 'c14', 'c15'])
    expect(affinityAudience(profiles, new Set())).toEqual([])
  })
  it('ordena existentes y propuestas por puntaje; ignora grupos de menos de 5', () => {
    const out = buildSegmentSuggestions({
      segments: [{ id: 1, name: 'Todos', members: stats.map((s) => s.customer_id) }, { id: 2, name: 'Pequeño', members: ['c1', 'c2'] }],
      stats, profiles, scopeCategoryIds: [1], categoryNames: new Map([[1, 'Ropa']]), now,
    })
    expect(out[0]).toMatchObject({ kind: 'affinity', name: 'Interesados en Ropa', size: 6 })
    expect(out.some((s) => s.segmentId === 2)).toBe(false)
    expect(out.find((s) => s.segmentId === 1)).toBeDefined()
    expect(out.length).toBeLessThanOrEqual(6)
    expect(JSON.stringify(out)).not.toMatch(/c1[0-9]?"/) // nunca lista clientes
  })
})
