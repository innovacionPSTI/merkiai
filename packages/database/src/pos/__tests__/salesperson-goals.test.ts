import { posBrandPalette, operatorInScope, locationInScope, validatePanelSupervisor, buildLocationGoals, validateLocationGoal, normalizePosSettings, receiptLines, posAlerts, computeSaleTotals } from '../domain'
import { salespersonEditable } from '../../queries/pos'

describe('HU-522 · asesor', () => {
  it('la tienda puede exigir asesor (apagado por defecto)', () => {
    expect(normalizePosSettings(null).requireSalesperson).toBe(false)
    expect(normalizePosSettings({ requireSalesperson: true }).requireSalesperson).toBe(true)
  })
  it('el recibo muestra el asesor solo si no es quien cobra', () => {
    const base = { storeName: 'T', locationName: 'Sede', ticket: 'C1-1', date: 'hoy', operator: 'Ana', lines: [{ name: 'X', qty: 1, amount: 10 }], totals: computeSaleTotals([{ qty: 1, unitPrice: 10 }], 0, 0, [], 2), tenders: [{ method: 'cash' as const, amount: 10 }], money: (n: number) => `$${n}` }
    expect(receiptLines({ ...base, salesperson: 'Luis' }).join('\n')).toContain('Asesor: Luis')
    expect(receiptLines({ ...base, salesperson: 'Ana' }).join('\n')).not.toContain('Asesor:')
    expect(receiptLines(base).join('\n')).not.toContain('Asesor:')
  })
  it('alerta las ventas sin asesor cuando la tienda lo exige', () => {
    const a = posAlerts({ now: Date.now(), devices: [], openSessions: [], closedSessions: [], flaggedOrders: [{ id: 7, ticket: 'C1-9', flags: ['no_salesperson'] }] } as never)
    expect(a).toEqual([expect.objectContaining({ kind: 'no_salesperson', ref: 7 })])
  })
  it('solo se corrigen ventas del mes actual o del anterior', () => {
    const now = new Date('2026-12-24T12:00:00Z')
    expect(salespersonEditable('2026-12-01T00:00:00Z', now)).toBe(true)
    expect(salespersonEditable('2026-11-03T00:00:00Z', now)).toBe(true)
    expect(salespersonEditable('2026-10-31T23:00:00Z', now)).toBe(false)
    expect(salespersonEditable('2027-01-02T00:00:00Z', now)).toBe(false)
    expect(salespersonEditable('no-fecha', now)).toBe(false)
  })
})

describe('HU-523 · metas por sede', () => {
  it('avance por la sede de la caja y cuadre con las metas de sus asesores', () => {
    const r = buildLocationGoals({
      locations: [{ id: 1, name: 'Centro' }, { id: 2, name: 'Norte' }],
      goals: [{ id: 10, location_id: 1, target: 1000 }],
      orders: [
        { pos_device_id: 100, total: 700, tip_amount: 50, refunded_amount: 0 },
        { pos_device_id: 100, total: 400, refunded_amount: 100 },
        { pos_device_id: 200, total: 300 },
        { pos_device_id: 999, total: 50 },
      ],
      deviceLocation: new Map([[100, 1], [200, 2]]),
      advisorGoals: [{ operator_id: 1, target: 600 }, { operator_id: 2, target: 500 }, { operator_id: 3, target: 200 }],
      operatorLocations: new Map([[1, [1]], [2, [1]], [3, null]]),
    })
    const centro = r.rows.find((x) => x.locationId === 1)!
    expect(centro).toMatchObject({ net: 950, tickets: 2, target: 1000, progressPct: 95, achieved: false, advisorTargets: 1100, advisors: 2, gap: -100, goalId: 10 })
    expect(r.rows.find((x) => x.locationId === 2)).toMatchObject({ net: 300, target: null, gap: null, progressPct: 0 })
    expect(r.unassignedAdvisorTargets).toBe(200)
    expect(r.rows.map((x) => x.locationName)).toEqual(['Centro', 'Norte'])
  })
  it('valida la meta de la sede', () => {
    expect(validateLocationGoal({ locationId: 1, period: '2026-12', target: '1500.555' })).toEqual({ ok: true, goal: { locationId: 1, period: '2026-12', target: 1500.56 } })
    expect(validateLocationGoal({ locationId: 0, period: '2026-12', target: 1 })).toMatchObject({ ok: false })
    expect(validateLocationGoal({ locationId: 1, period: '2026-13', target: 1 })).toMatchObject({ ok: false })
    expect(validateLocationGoal({ locationId: 1, period: '2026-12', target: 0 })).toMatchObject({ ok: false })
  })
})

describe('HU-524 · alcance del supervisor de sede', () => {
  it('un asesor está en el alcance si todas sus sedes lo están', () => {
    expect(operatorInScope([1], null)).toBe(true)
    expect(operatorInScope([1], [1, 2])).toBe(true)
    expect(operatorInScope([1, 3], [1, 2])).toBe(false)
    expect(operatorInScope(null, [1])).toBe(false) // asesor de todas las sedes: solo el Admin
    expect(operatorInScope([], [1])).toBe(false)
  })
  it('sede en el alcance', () => {
    expect(locationInScope(5, null)).toBe(true)
    expect(locationInScope(5, [5])).toBe(true)
    expect(locationInScope(6, [5])).toBe(false)
    expect(locationInScope(null, [5])).toBe(false)
  })
  it('valida el supervisor', () => {
    expect(validatePanelSupervisor({ email: 'X@Y.co', locationIds: [2, '2', 3] })).toEqual({ ok: true, value: { email: 'x@y.co', locationIds: [2, 3] } })
    expect(validatePanelSupervisor({ email: 'x@y.co', locationIds: [] }).ok).toBe(false)
    expect(validatePanelSupervisor({ email: 'malo', locationIds: [1] }).ok).toBe(false)
  })
})

describe('HU-525 · color de la tienda en la caja', () => {
  it('convierte el acento a la paleta de la caja con texto legible', () => {
    expect(posBrandPalette('#4F46E5')).toEqual({ primary: '79 70 229', dark: '67 60 195', contrast: '#fff' })
    expect(posBrandPalette('facc15')?.contrast).toBe('#111827') // amarillo: texto oscuro
    expect(posBrandPalette('#000000')?.contrast).toBe('#fff')
  })
  it('ignora valores inválidos (queda el color por defecto)', () => {
    for (const v of [null, undefined, '', 'red', '#fff', '#12345g', 'url(x)']) expect(posBrandPalette(v)).toBeNull()
  })
})
