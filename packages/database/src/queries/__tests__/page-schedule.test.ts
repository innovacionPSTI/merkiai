/**
 * HU-378 · Publicación programada de páginas.
 */
import { pageScheduleState, isPageLive, normalizeSchedule } from '../page-schedule'

const NOW = new Date('2026-12-10T15:00:00.000Z')

describe('pageScheduleState / isPageLive', () => {
  it('sin ventana (o sin migración) se comporta como hoy', () => {
    expect(pageScheduleState({ enabled: true }, NOW)).toBe('live')
    expect(pageScheduleState({ enabled: false }, NOW)).toBe('draft')
    expect(isPageLive({ enabled: true, publish_at: null, unpublish_at: null }, NOW)).toBe(true)
    expect(isPageLive({}, NOW)).toBe(true)
  })

  it('antes de publish_at está programada; desde publish_at, visible', () => {
    expect(pageScheduleState({ enabled: true, publish_at: '2026-12-10T15:00:01Z' }, NOW)).toBe('scheduled')
    expect(pageScheduleState({ enabled: true, publish_at: '2026-12-10T15:00:00Z' }, NOW)).toBe('live')
  })

  it('unpublish_at es exclusivo: en el instante exacto ya venció', () => {
    expect(pageScheduleState({ enabled: true, unpublish_at: '2026-12-10T15:00:00Z' }, NOW)).toBe('expired')
    expect(pageScheduleState({ enabled: true, unpublish_at: '2026-12-10T15:00:01Z' }, NOW)).toBe('live')
  })

  it('un borrador nunca se ve aunque esté en ventana', () => {
    expect(isPageLive({ enabled: false, publish_at: '2026-01-01T00:00:00Z', unpublish_at: '2027-01-01T00:00:00Z' }, NOW)).toBe(false)
  })

  it('fechas corruptas se ignoran (no bloquean la página)', () => {
    expect(isPageLive({ enabled: true, publish_at: 'no-es-fecha' }, NOW)).toBe(true)
  })
})

describe('normalizeSchedule', () => {
  it('normaliza a ISO y vacío = quitar límite', () => {
    const r = normalizeSchedule({ publish_at: '2026-12-24T08:00:00-05:00', unpublish_at: '' })
    expect(r).toEqual({ ok: true, value: { publish_at: '2026-12-24T13:00:00.000Z', unpublish_at: null } })
  })

  it('solo devuelve las claves presentes', () => {
    expect(normalizeSchedule({ unpublish_at: null })).toEqual({ ok: true, value: { unpublish_at: null } })
  })

  it('rechaza fechas inválidas o tipos raros', () => {
    expect(normalizeSchedule({ publish_at: 'mañana' })).toEqual({ ok: false, error: 'invalid_date' })
    expect(normalizeSchedule({ publish_at: 123 })).toEqual({ ok: false, error: 'invalid_date' })
  })

  it('fin debe ser posterior al inicio, también contra la ventana guardada', () => {
    expect(normalizeSchedule({ publish_at: '2026-12-24T10:00:00Z', unpublish_at: '2026-12-24T10:00:00Z' }))
      .toEqual({ ok: false, error: 'end_before_start' })
    expect(normalizeSchedule({ unpublish_at: '2026-12-01T00:00:00Z' }, { publish_at: '2026-12-24T00:00:00Z' }))
      .toEqual({ ok: false, error: 'end_before_start' })
    expect(normalizeSchedule({ publish_at: null }, { publish_at: '2026-12-24T00:00:00Z', unpublish_at: '2026-12-01T00:00:00Z' }))
      .toMatchObject({ ok: true })
  })
})
