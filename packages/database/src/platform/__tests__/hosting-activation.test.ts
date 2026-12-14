import { activationSeconds, activationStats } from '../custom-domains'

describe('HU-516 · tiempo de activación de dominios', () => {
  it('segundos entre el alta y el primer activo', () => {
    expect(activationSeconds({ linkedAt: '2026-01-01T00:00:00Z', activeAt: '2026-01-01T00:05:00Z' })).toBe(300)
    expect(activationSeconds({ linkedAt: '2026-01-01T00:00:00Z', activeAt: null })).toBeNull()
    expect(activationSeconds({ linkedAt: '2026-01-01T00:10:00Z', activeAt: '2026-01-01T00:00:00Z' })).toBeNull()
  })
  it('mediana y p90', () => {
    const rows = [60, 120, 180, 240, 3600].map((s) => ({ linkedAt: '2026-01-01T00:00:00Z', activeAt: new Date(Date.parse('2026-01-01T00:00:00Z') + s * 1000).toISOString() }))
    expect(activationStats([...rows, { linkedAt: null, activeAt: null }])).toEqual({ count: 5, medianSec: 180, p90Sec: 3600 })
    expect(activationStats([])).toEqual({ count: 0, medianSec: null, p90Sec: null })
  })
})
