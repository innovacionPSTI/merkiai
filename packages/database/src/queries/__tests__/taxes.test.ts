import { resolveTaxRule, computeOrderTaxes, normalizeTaxRule, type TaxRule } from '../taxes'
import { getSalesReport } from '../reports'

const rules: TaxRule[] = [
  { id: 1, tax_class_id: 1, country: null, region: null, rate: 19, tax_name: 'IVA' },
  { id: 2, tax_class_id: 1, country: 'CO', region: 'San Andrés', rate: 0, tax_name: 'IVA' },
  { id: 3, tax_class_id: 2, country: 'CO', region: null, rate: 5, tax_name: 'IVA' },
  { id: 4, tax_class_id: 1, country: 'MX', region: null, rate: 16, tax_name: 'IVA' },
]

describe('HU-149 · resolución de tarifa', () => {
  it('gana la regla más específica; sin clase usa la por defecto', () => {
    expect(resolveTaxRule(1, { country: 'CO' }, rules, 1)?.rate).toBe(19)
    expect(resolveTaxRule(1, { country: 'co', region: 'san andrés' }, rules, 1)?.rate).toBe(0)
    expect(resolveTaxRule(1, { country: 'MX' }, rules, 1)?.rate).toBe(16)
    expect(resolveTaxRule(null, { country: 'CO' }, rules, 2)?.rate).toBe(5)
    expect(resolveTaxRule(2, { country: 'US' }, rules, 1)).toBeNull()
    expect(resolveTaxRule(null, { country: 'CO' }, rules, null)).toBeNull()
  })
})

describe('HU-149 · impuestos del pedido', () => {
  it('precios con IVA incluido: tarifas mixtas, descuento proporcional, envío con la clase por defecto', () => {
    const r = computeOrderTaxes({
      lines: [{ amount: 119_000, taxClassId: 1 }, { amount: 105_000, taxClassId: 2 }],
      shipping: 11_900, discount: 0, destination: { country: 'CO' }, rules, defaultClassId: 1, pricesIncludeTax: true, decimals: 0,
    })
    expect(r.lineRates).toEqual([19, 5])
    expect(r.shippingRate).toBe(19)
    expect(r.total).toBe(235_900)
    expect(r.tax).toBe(19_000 + 1_900 + 5_000)
    expect(r.breakdown).toEqual([{ name: 'IVA', rate: 19, base: 110_000, tax: 20_900 }, { name: 'IVA', rate: 5, base: 100_000, tax: 5_000 }])
  })
  it('descuento repartido y precios sin impuesto incluido (se suma)', () => {
    const r = computeOrderTaxes({ lines: [{ amount: 100, taxClassId: 1 }], shipping: 0, discount: 20, destination: { country: 'MX' }, rules, defaultClassId: 1, pricesIncludeTax: false })
    expect(r).toMatchObject({ tax: 12.8, total: 92.8 })
  })
  it('región exenta y destino sin regla → sin impuesto', () => {
    expect(computeOrderTaxes({ lines: [{ amount: 100, taxClassId: 1 }], shipping: 0, discount: 0, destination: { country: 'CO', region: 'San Andrés' }, rules, defaultClassId: 1, pricesIncludeTax: true })).toMatchObject({ tax: 0, total: 100, breakdown: [] })
    expect(computeOrderTaxes({ lines: [{ amount: 100, taxClassId: 2 }], shipping: 0, discount: 0, destination: { country: 'US' }, rules, defaultClassId: 1, pricesIncludeTax: true }).tax).toBe(0)
  })
  it('valida reglas del panel', () => {
    expect(normalizeTaxRule({ tax_class_id: 1, rate: 120 }).ok).toBe(false)
    expect(normalizeTaxRule({ tax_class_id: 1, rate: 5, country: 'COL' }).ok).toBe(false)
    expect(normalizeTaxRule({ tax_class_id: 1, rate: 5, region: 'Antioquia' }).ok).toBe(false)
    expect(normalizeTaxRule({ tax_class_id: 1, rate: '8', country: 'co', tax_name: 'INC' })).toEqual({ ok: true, value: { tax_class_id: 1, country: 'CO', region: null, rate: 8, tax_name: 'INC' } })
  })
})

describe('HU-149 AC-3 · reporte de ventas con impuestos', () => {
  it('suma impuestos y agrega el desglose', async () => {
    const rows = [
      { created_at: '2026-12-01T10:00:00Z', total: 119_000, status: 'processing', items: [], currency: 'COP', tax_amount: 19_000, tax_breakdown: [{ name: 'IVA', rate: 19, base: 100_000, tax: 19_000 }] },
      { created_at: '2026-12-01T12:00:00Z', total: 105_000, status: 'processing', items: [], currency: 'COP', tax_amount: 5_000, tax_breakdown: [{ name: 'IVA', rate: 5, base: 100_000, tax: 5_000 }] },
      { created_at: '2026-12-02T12:00:00Z', total: 50_000, status: 'cancelled', items: [], currency: 'COP', tax_amount: 9_000, tax_breakdown: null },
    ]
    const q: Record<string, unknown> = {}
    for (const k of ['select', 'gte', 'lt']) q[k] = () => q
    q.order = async () => ({ data: rows })
    const r = await getSalesReport({ from: () => q } as never, { from: '2026-12-01', to: '2026-12-02' })
    expect(r.tax).toBe(24_000)
    expect(r.taxBreakdown).toHaveLength(2)
    expect(r.byDay[0]).toMatchObject({ date: '2026-12-01', tax: 24_000 })
  })
})
