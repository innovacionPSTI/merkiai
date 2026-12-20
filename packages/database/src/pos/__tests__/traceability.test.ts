/** HU-511 · seriales, lotes y vencimientos (reglas puras). */
import { normalizeTraceCode, isIsoDate, validateLineTrace, expiryStatus, duplicateSerials, variantWeightFields } from '../domain'

describe('normalizeTraceCode', () => {
  it('limpia, recorta y pasa a mayúsculas', () => {
    expect(normalizeTraceCode('  sn-00a1\t ')).toBe('SN-00A1')
    expect(normalizeTraceCode('  ')).toBeNull()
    expect(normalizeTraceCode(12)).toBeNull()
    expect(normalizeTraceCode('x'.repeat(100), 60)).toHaveLength(60)
  })
  it('fechas ISO', () => {
    expect(isIsoDate('2027-02-28')).toBe(true)
    expect(isIsoDate('28/02/2027')).toBe(false)
  })
})

describe('validateLineTrace', () => {
  it('sin trazabilidad no exige nada', () => expect(validateLineTrace(3, 'none', null)).toBeNull())
  it('serial: uno distinto por unidad', () => {
    expect(validateLineTrace(2, 'serial', { serials: ['A1', 'a2'] })).toBeNull()
    expect(validateLineTrace(2, 'serial', { serials: ['A1'] })).toMatch(/faltan seriales/)
    expect(validateLineTrace(2, 'serial', { serials: ['A1', ' a1 '] })).toMatch(/repetidos/)
    expect(validateLineTrace(1.5, 'serial', { serials: ['A1'] })).toMatch(/unidad/)
  })
  it('lote: código obligatorio y vencimiento válido', () => {
    expect(validateLineTrace(5, 'lot', { lot: 'L-2026-12' })).toBeNull()
    expect(validateLineTrace(5, 'lot', { lot: 'L1', expiresOn: '2027-01-31' })).toBeNull()
    expect(validateLineTrace(5, 'lot', {})).toMatch(/lote/)
    expect(validateLineTrace(5, 'lot', { lot: 'L1', expiresOn: '31/01/2027' })).toMatch(/vencimiento/)
  })
})

describe('expiryStatus', () => {
  it('vencido, por vencer o vigente', () => {
    expect(expiryStatus('2026-12-18', '2026-12-19')).toBe('expired')
    expect(expiryStatus('2026-12-19', '2026-12-19')).toBe('soon')
    expect(expiryStatus('2027-01-10', '2026-12-19')).toBe('soon')
    expect(expiryStatus('2027-06-01', '2026-12-19')).toBe('ok')
    expect(expiryStatus(null, '2026-12-19')).toBeNull()
  })
})

describe('duplicateSerials', () => {
  it('detecta el mismo serial del mismo producto en varias líneas', () => {
    expect(duplicateSerials([{ variantId: 1, trace: { serials: ['a1'] } }, { variantId: 1, trace: { serials: ['A1'] } }, { variantId: 2, trace: { serials: ['A1'] } }])).toEqual(['A1'])
    expect(duplicateSerials([{ variantId: 1 }])).toEqual([])
  })
})

describe('variantWeightFields · tracking', () => {
  it('acepta los modos conocidos y rechaza otros', () => {
    expect(variantWeightFields({ tracking: 'serial' })).toEqual({ tracking: 'serial' })
    expect(variantWeightFields({ tracking: 'imei' })).toEqual({ error: 'Trazabilidad inválida.' })
  })
})
