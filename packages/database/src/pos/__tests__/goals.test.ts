/** HU-512 · metas y comisiones por asesor (reglas puras). */
import { isGoalPeriod, goalPeriodOf, goalPeriodRange, validatePosGoal, goalProgress, netSalesBySalesperson } from '../domain'

describe('periodo', () => {
  it('valida YYYY-MM', () => {
    expect(isGoalPeriod('2026-12')).toBe(true)
    expect(isGoalPeriod('2026-13')).toBe(false)
    expect(isGoalPeriod('26-12')).toBe(false)
  })
  it('rango del mes (fin exclusivo, cambio de año)', () => {
    expect(goalPeriodRange('2026-12')).toEqual({ from: '2026-12-01T00:00:00.000Z', to: '2027-01-01T00:00:00.000Z' })
  })
  it('mes según la zona de la tienda', () => {
    // 1 de enero 03:00 UTC = 31 de diciembre 22:00 en Bogotá.
    expect(goalPeriodOf(new Date('2027-01-01T03:00:00Z'))).toBe('2026-12')
    expect(goalPeriodOf(new Date('2027-01-01T03:00:00Z'), 'UTC')).toBe('2027-01')
  })
})

describe('validatePosGoal', () => {
  it('acepta y redondea', () => {
    expect(validatePosGoal({ operatorId: 3, period: '2026-12', target: '1000000.456', commissionPct: 2.5, bonusPct: '1' }))
      .toEqual({ ok: true, goal: { operatorId: 3, period: '2026-12', target: 1000000.46, commissionPct: 2.5, bonusPct: 1 } })
  })
  it('rechaza datos inválidos', () => {
    expect(validatePosGoal({ operatorId: 0, period: '2026-12', target: 1 }).ok).toBe(false)
    expect(validatePosGoal({ operatorId: 1, period: '2026/12', target: 1 }).ok).toBe(false)
    expect(validatePosGoal({ operatorId: 1, period: '2026-12', target: -1 }).ok).toBe(false)
    expect(validatePosGoal({ operatorId: 1, period: '2026-12', target: 1, commissionPct: 120 }).ok).toBe(false)
  })
})

describe('goalProgress', () => {
  const goal = { target: 1_000_000, commissionPct: 2, bonusPct: 1 }
  it('sin cumplir: solo comisión', () => {
    expect(goalProgress(goal, 800_000, 0)).toEqual({ progressPct: 80, achieved: false, commission: 16_000, bonus: 0, earned: 16_000 })
  })
  it('cumplida: comisión + bono sobre todo lo vendido', () => {
    expect(goalProgress(goal, 1_200_000, 0)).toEqual({ progressPct: 120, achieved: true, commission: 24_000, bonus: 12_000, earned: 36_000 })
  })
  it('meta 0: sin avance ni bono; ventas negativas cuentan como 0', () => {
    expect(goalProgress({ target: 0, commissionPct: 1, bonusPct: 5 }, 500_000, 0)).toEqual({ progressPct: 0, achieved: false, commission: 5_000, bonus: 0, earned: 5_000 })
    expect(goalProgress(goal, -100, 0).commission).toBe(0)
  })
})

describe('netSalesBySalesperson', () => {
  it('resta propinas y devoluciones y cuenta tiquetes', () => {
    const m = netSalesBySalesperson([
      { salesperson_id: 7, total: 100_000, tip_amount: 10_000, refunded_amount: 0 },
      { salesperson_id: 7, total: '50000', tip_amount: null, refunded_amount: '20000' },
      { salesperson_id: 8, total: 30_000 },
      { salesperson_id: null, total: 999 },
    ])
    expect(m.get(7)).toEqual({ net: 120_000, tickets: 2 })
    expect(m.get(8)).toEqual({ net: 30_000, tickets: 1 })
    expect(m.size).toBe(2)
  })
})
