import { addPeriods, planOccurrences, templateToInput } from '../vip-recurrence'

describe('HU-296 · recurrencia de campañas VIP (puro)', () => {
  it('desplaza semanas, meses (con fin de mes) y años', () => {
    expect(addPeriods('2026-11-27T05:00:00.000Z', 'weekly', 2)).toBe('2026-12-11T05:00:00.000Z')
    expect(addPeriods('2026-01-31T15:00:00.000Z', 'monthly', 1)).toBe('2026-02-28T15:00:00.000Z')
    expect(addPeriods('2028-01-31T15:00:00.000Z', 'monthly', 1)).toBe('2028-02-29T15:00:00.000Z')
    expect(addPeriods('2026-11-27T05:00:00.000Z', 'yearly', 1)).toBe('2027-11-27T05:00:00.000Z')
  })

  it('anual (Black Friday): crea la del próximo año dentro del horizonte', () => {
    const occ = planOccurrences({ starts_at: '2026-11-27T05:00:00Z', ends_at: '2026-11-28T05:00:00Z' }, 'yearly',
      { now: new Date('2026-11-22T00:00:00Z'), existing: [0] })
    expect(occ).toEqual([{ index: 1, starts_at: '2027-11-27T05:00:00.000Z', ends_at: '2027-11-28T05:00:00.000Z' }])
  })

  it('mensual: respeta el máximo por delante, el "hasta" y lo ya creado', () => {
    const base = { starts_at: '2026-12-01T00:00:00Z', ends_at: '2026-12-03T00:00:00Z' }
    const now = new Date('2026-11-22T00:00:00Z')
    expect(planOccurrences(base, 'monthly', { now, existing: [0], maxAhead: 3 }).map((o) => o.index)).toEqual([1, 2])
    expect(planOccurrences(base, 'monthly', { now, existing: [0, 1], until: '2027-03-15T00:00:00Z' }).map((o) => o.index)).toEqual([2, 3])
  })

  it('no recrea ocurrencias que ya pasaron', () => {
    const occ = planOccurrences({ starts_at: '2026-01-05T00:00:00Z', ends_at: '2026-01-06T00:00:00Z' }, 'weekly',
      { now: new Date('2026-02-01T00:00:00Z'), existing: [0], maxAhead: 2 })
    expect(occ.every((o) => new Date(o.starts_at) > new Date('2026-02-01T00:00:00Z'))).toBe(true)
    expect(occ).toHaveLength(2)
  })

  it('sin recurrencia → nada', () => {
    expect(planOccurrences({ starts_at: '2026-01-01T00:00:00Z', ends_at: '2026-01-02T00:00:00Z' }, 'none', { now: new Date(), existing: [] })).toEqual([])
  })

  it('plantilla → campaña con la misma duración desde la fecha elegida', () => {
    const input = templateToInput('Black Friday', { segment_id: 3, offer_percent: 20, quota: null, duration_minutes: 1440, product_ids: [1], category_ids: [], recurrence: 'yearly' }, '2027-11-26T05:00:00Z')
    expect(input).toMatchObject({ segment_id: 3, offer_percent: 20, starts_at: '2027-11-26T05:00:00.000Z', ends_at: '2027-11-27T05:00:00.000Z', recurrence: 'yearly', product_ids: [1] })
  })
})
