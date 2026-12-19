/** HU-510 · venta por peso o granel (reglas puras). */
import {
  ean13CheckDigit, parseScaleBarcode, normalizeScaleBarcode, normalizePlu, weightQty, weightFromLabelPrice, parseScaleReading, qtyLabel, variantWeightFields,
  DEFAULT_SCALE_BARCODE, normalizePosSettings,
} from '../domain'
import { legacyUnits } from '../../lib/stock'

const on = { ...DEFAULT_SCALE_BARCODE, enabled: true }

describe('etiquetas de báscula (EAN-13)', () => {
  it('dígito de control', () => {
    expect(ean13CheckDigit('400638133393')).toBe(1)
    expect(ean13CheckDigit('200012300350')).toBe(4)
  })
  it('peso embebido: prefijo 20 + PLU de 5 + peso de 5 con 3 decimales', () => {
    expect(parseScaleBarcode('2000123003504', on)).toEqual({ plu: '00123', weight: 0.35 })
  })
  it('precio embebido', () => {
    expect(parseScaleBarcode('2901230123454', { ...on, prefix: '29', value: 'price' })).toEqual({ plu: '01230', price: 12345 })
  })
  it('prefijo de dos dígitos y PLU de 4', () => {
    expect(parseScaleBarcode('2012340012504', { ...on, prefix: '20', pluDigits: 4 })).toEqual({ plu: '1234', weight: 1.25 })
  })
  it('rechaza apagado, control inválido, otro prefijo o valor cero', () => {
    expect(parseScaleBarcode('2000123003504', DEFAULT_SCALE_BARCODE)).toBeNull()
    expect(parseScaleBarcode('2000123003505', on)).toBeNull()
    expect(parseScaleBarcode('4006381333931', on)).toBeNull()
    expect(parseScaleBarcode('200012300000' + ean13CheckDigit('200012300000'), on)).toBeNull()
  })
  it('normaliza la configuración dejando al menos 4 dígitos para el valor', () => {
    expect(normalizeScaleBarcode({ enabled: true, prefix: '27', pluDigits: 6, value: 'price', weightDecimals: 9 })).toEqual({ enabled: true, prefix: '27', pluDigits: 6, value: 'price', weightDecimals: 3 })
    expect(normalizeScaleBarcode({ prefix: '3' }).prefix).toBe('20')
    expect(normalizePosSettings({}).scaleBarcode.enabled).toBe(false)
  })
})

describe('peso', () => {
  it('PLU sin ceros a la izquierda', () => {
    expect(normalizePlu('00123')).toBe('123')
    expect(normalizePlu('12a')).toBeNull()
  })
  it('cantidad con 3 decimales y límites', () => {
    expect(weightQty(0.34567)).toBe(0.346)
    expect(weightQty(0)).toBeNull()
    expect(weightQty(20000)).toBeNull()
  })
  it('peso desde el precio de la etiqueta', () => {
    expect(weightFromLabelPrice(7000, 20000)).toBe(0.35)
    expect(weightFromLabelPrice(7000, 0)).toBeNull()
  })
  it('lectura de báscula con conversión de unidades', () => {
    expect(parseScaleReading('ST,GS,+  0.350kg\r\n', 'kg')).toBe(0.35)
    expect(parseScaleReading('350 g', 'kg')).toBe(0.35)
    expect(parseScaleReading('0,35 kg', 'g')).toBe(350)
    expect(parseScaleReading('1.00 lb', 'kg')).toBe(0.454)
    expect(parseScaleReading('  0.500', 'kg')).toBe(0.5)
    expect(parseScaleReading('ERR', 'kg')).toBeNull()
  })
  it('etiqueta de cantidad', () => {
    expect(qtyLabel(0.35, 'kg')).toBe('0.35 kg')
    expect(qtyLabel(350, 'g')).toBe('350 g')
    expect(qtyLabel(2)).toBe('2')
  })
  it('stock general entero: redondea hacia arriba', () => {
    expect(legacyUnits(0.35)).toBe(1)
    expect(legacyUnits(2)).toBe(2)
    expect(legacyUnits(2.0000001)).toBe(2)
  })
})

describe('variantWeightFields', () => {
  it('solo devuelve lo que llega y valida', () => {
    expect(variantWeightFields({})).toEqual({})
    expect(variantWeightFields({ sold_by_weight: true, weight_unit: 'g', scale_plu: ' 00123 ' })).toEqual({ sold_by_weight: true, weight_unit: 'g', scale_plu: '00123' })
    expect(variantWeightFields({ scale_plu: '' })).toEqual({ scale_plu: null })
    expect(variantWeightFields({ weight_unit: 'oz' })).toEqual({ error: 'Unidad de peso inválida.' })
    expect(variantWeightFields({ scale_plu: '1234567' })).toHaveProperty('error')
  })
})
