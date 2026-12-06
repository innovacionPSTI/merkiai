import {
  nitCheckDigit, normalizeFiscalSettings, normalizeRangeInput, rangeStatus, normalizeOrderBilling, decideFiscalDocType,
  buildFiscalLines, buildFiscalDocument, buyerParty, sanitizeProviderResponse, fiscalNextAttempt, processFiscalDocuments,
  DEFAULT_FISCAL_SETTINGS, FINAL_CONSUMER, type InvoiceableOrder, type FiscalSettings,
} from '../einvoicing'
import { SimulatedInvoicingProvider, getInvoicingProvider, validateFiscalDocument } from '../../providers/invoicing/index'

jest.mock('../integration-instances', () => ({ getActiveInstance: jest.fn() }))
import { getActiveInstance } from '../integration-instances'

const settings: FiscalSettings = { ...DEFAULT_FISCAL_SETTINGS, enabled: true, legalName: 'Tienda SAS', taxId: '800197268', taxIdDv: '4', address: 'Cl 1 # 2-3', city: 'Cali', email: 'f@tienda.co' }
const order: InvoiceableOrder = {
  id: 7, order_number: 'MK-7', created_at: '2026-12-01T10:00:00Z', currency: 'COP', total: 119_000 + 10_000, shipping_cost: 10_000, discount: 0,
  payment_method: 'wompi', payment_status: 'approved', customer_email: 'c@x.co',
  items: [{ product_name: 'Taza', variant_label: 'Azul', qty: 1, price: 119_000 }],
}

describe('HU-166 · reglas fiscales', () => {
  it('dígito de verificación del NIT', () => {
    expect(nitCheckDigit('800197268')).toBe('4')
    expect(nitCheckDigit('800.197.268')).toBe('4')
    expect(nitCheckDigit('')).toBeNull()
  })
  it('datos fiscales: DV incorrecto, faltantes al activar y valores válidos', () => {
    expect(normalizeFiscalSettings({ ...settings, taxIdDv: '5' })).toMatchObject({ ok: false })
    expect(normalizeFiscalSettings({ enabled: true, legalName: 'X' })).toMatchObject({ ok: false, error: expect.stringContaining('NIT') })
    expect(normalizeFiscalSettings({ ...settings, defaultTaxRate: 120 }).ok).toBe(false)
    const ok = normalizeFiscalSettings({ ...settings })
    expect(ok).toMatchObject({ ok: true, value: { enabled: true, taxId: '800197268', defaultTaxRate: 19 } })
  })
  it('numeración: validación y alertas', () => {
    expect(normalizeRangeInput({ docType: 'otro', rangeFrom: 1, rangeTo: 10 }).ok).toBe(false)
    expect(normalizeRangeInput({ docType: 'invoice', prefix: 'fe-1', rangeFrom: 1, rangeTo: 10 }).ok).toBe(false)
    expect(normalizeRangeInput({ docType: 'invoice', prefix: 'fe', rangeFrom: 10, rangeTo: 1 }).ok).toBe(false)
    expect(normalizeRangeInput({ docType: 'invoice', prefix: 'fe', rangeFrom: 1, rangeTo: 1000, validFrom: '2026-01-01', validTo: '2027-01-01' })).toMatchObject({ ok: true, value: { prefix: 'FE' } })
    const base = { rangeFrom: 1, rangeTo: 100, validFrom: '2026-01-01', validTo: '2027-06-01' }
    expect(rangeStatus({ ...base, nextNumber: 10 }, '2026-12-01')).toMatchObject({ remaining: 91, alert: null })
    expect(rangeStatus({ ...base, nextNumber: 85 }, '2026-12-01').alert).toBe('low')
    expect(rangeStatus({ ...base, nextNumber: 101 }, '2026-12-01').alert).toBe('exhausted')
    expect(rangeStatus({ ...base, nextNumber: 10 }, '2027-07-01').alert).toBe('expired')
    expect(rangeStatus({ ...base, nextNumber: 10 }, '2027-05-20').alert).toBe('expiring')
  })
  it('datos de facturación del comprador', () => {
    expect(normalizeOrderBilling(undefined)).toEqual({ ok: true, value: null })
    expect(normalizeOrderBilling({ wants_invoice: false })).toEqual({ ok: true, value: null })
    expect(normalizeOrderBilling({ wants_invoice: true, doc_type: 'XX' }).ok).toBe(false)
    expect(normalizeOrderBilling({ wants_invoice: true, doc_type: 'NIT', doc_number: '800197268', dv: '1', name: 'Empresa', email: 'a@b.co' }).ok).toBe(false)
    expect(normalizeOrderBilling({ wants_invoice: true, doc_type: 'NIT', doc_number: '800197268', name: 'Empresa', email: 'a@b.co' })).toMatchObject({ ok: true, value: { dv: '4' } })
  })
  it('tipo de documento: factura en línea; tiquete POS solo en mostrador bajo el tope', () => {
    const s = { uvtValue: 50_000, posMaxUvt: 5 }
    expect(decideFiscalDocType({ total: 100_000 }, s)).toBe('invoice')
    expect(decideFiscalDocType({ total: 100_000 }, s, 'pos')).toBe('pos_ticket')
    expect(decideFiscalDocType({ total: 300_000 }, s, 'pos')).toBe('invoice')
    expect(decideFiscalDocType({ total: 100_000, billing: { wants_invoice: true } }, s, 'pos')).toBe('invoice')
    expect(decideFiscalDocType({ total: 100_000 }, { uvtValue: null, posMaxUvt: 5 }, 'pos')).toBe('invoice')
  })
})

describe('HU-166 · documento canónico', () => {
  it('líneas con IVA incluido, envío como línea y suma igual al total', () => {
    const lines = buildFiscalLines(order, settings)
    expect(lines).toHaveLength(2)
    expect(lines[0]).toMatchObject({ description: 'Taza · Azul', qty: 1, unitPrice: 100_000, taxRate: 19, taxAmount: 19_000, total: 119_000 })
    expect(lines[1]).toMatchObject({ description: 'Envío', total: 10_000 })
    expect(lines.reduce((n, l) => n + l.total, 0)).toBe(order.total)
  })
  it('reparte descuentos/crédito en proporción y ajusta el redondeo', () => {
    const o = { ...order, total: 100_000, items: [{ product_name: 'A', qty: 3, price: 33_333 }, { product_name: 'B', qty: 1, price: 50_000 }], shipping_cost: 0 }
    const lines = buildFiscalLines(o, settings)
    expect(Math.round(lines.reduce((n, l) => n + l.total, 0) * 100) / 100).toBe(100_000)
  })
  it('precios sin impuesto incluido y tarifa por ítem', () => {
    const o = { ...order, total: 105_000, shipping_cost: 0, items: [{ product_name: 'Libro', qty: 1, price: 105_000, tax_rate: 5 }] }
    const [l] = buildFiscalLines(o, { ...settings, pricesIncludeTax: true })
    expect(l).toMatchObject({ taxRate: 5, unitPrice: 100_000, taxAmount: 5000 })
  })
  it('comprador: consumidor final o datos del checkout', () => {
    expect(buyerParty(order)).toMatchObject({ docNumber: FINAL_CONSUMER.docNumber, name: 'Consumidor final', email: 'c@x.co' })
    expect(buyerParty({ ...order, billing: { wants_invoice: true, doc_type: 'CC', doc_number: '123', name: 'Ana', email: 'ana@x.co' } })).toMatchObject({ docNumber: '123', name: 'Ana' })
  })
  it('documento válido y emisión simulada; el simulado no opera en producción', async () => {
    const doc = buildFiscalDocument({ order, settings, docType: 'invoice', numbering: { prefix: 'FE', number: 1 }, issueDate: '2026-12-01T10:00:00Z' })
    expect(doc).toMatchObject({ fullNumber: 'FE1', totals: { total: 129_000, tax: 20_596.64 } })
    expect(validateFiscalDocument(doc)).toEqual([])
    const r = await new SimulatedInvoicingProvider().emit(doc)
    expect(r).toMatchObject({ status: 'issued', providerRef: 'SIM-FE1' })
    expect(getInvoicingProvider({ provider: 'simulado', production: true })).toBeNull()
    expect(getInvoicingProvider({ provider: 'desconocido', production: false })).toBeNull()
    expect(validateFiscalDocument({ ...doc, seller: { ...doc.seller, docNumber: '' } })).toContain('Faltan los datos fiscales del emisor')
  })
  it('saneamiento de respuesta y espera de reintentos', () => {
    expect(sanitizeProviderResponse({ id: 'x', access_token: 's', signatureValue: 'y', message: 'ok' })).toEqual({ id: 'x', message: 'ok' })
    expect(fiscalNextAttempt(0, 0)).toBe(new Date(60_000).toISOString())
    expect(fiscalNextAttempt(5, 0)).toBeNull()
  })
})

describe('HU-166 · trabajador de emisión', () => {
  type Row = Record<string, unknown>
  function fakeDb(state: { docs: Row[]; settings: Row | null; order: Row | null; alloc: Row | null }) {
    const updates: Row[] = []
    const chain = (table: string) => {
      const q: Record<string, unknown> = {}
      let patch: Row | null = null
      const self = new Proxy(q, {
        get(_t, prop: string) {
          if (prop === 'then') {
            if (patch) { updates.push({ table, ...patch }); return (res: (v: unknown) => void) => res({ error: null }) }
            if (table === 'fiscal_documents') return (res: (v: unknown) => void) => res({ data: state.docs, error: null })
            return (res: (v: unknown) => void) => res({ data: [], error: null })
          }
          if (prop === 'maybeSingle') return async () => ({ data: table === 'fiscal_settings' ? state.settings : table === 'orders' ? state.order : null, error: null })
          if (prop === 'update') return (p: Row) => { patch = p; return self }
          return () => self
        },
      })
      return self
    }
    return { db: { from: (t: string) => chain(t), rpc: async () => ({ data: state.alloc, error: null }) } as never, updates }
  }
  const settingsRow = { enabled: true, legal_name: 'Tienda SAS', tax_id: '800197268', tax_id_dv: '4', address: 'Cl 1', city: 'Cali', email: 'f@t.co', default_tax_rate: 19, prices_include_tax: true }

  it('sin proveedor activo: el documento espera con el motivo', async () => {
    ;(getActiveInstance as jest.Mock).mockResolvedValue(null)
    const { db, updates } = fakeDb({ docs: [{ id: 1, order_id: 7, doc_type: 'invoice', attempts: 0 }], settings: settingsRow, order: order as unknown as Row, alloc: null })
    const r = await processFiscalDocuments(db, 't', { production: false, now: 0 })
    expect(r).toMatchObject({ processed: 1, waiting: 1 })
    expect(updates[0]).toMatchObject({ last_error: 'Sin proveedor de facturación activo.' })
  })
  it('sin numeración vigente: espera; con numeración: numera y emite (simulado)', async () => {
    ;(getActiveInstance as jest.Mock).mockResolvedValue({ provider: 'simulado', credentials: {} })
    const a = fakeDb({ docs: [{ id: 1, order_id: 7, doc_type: 'invoice', attempts: 0 }], settings: settingsRow, order: order as unknown as Row, alloc: { ok: false } })
    expect(await processFiscalDocuments(a.db, 't', { production: false, now: 0 })).toMatchObject({ waiting: 1 })
    const b = fakeDb({ docs: [{ id: 1, order_id: 7, doc_type: 'invoice', attempts: 0 }], settings: settingsRow, order: order as unknown as Row, alloc: { ok: true, range_id: 3, prefix: 'FE', number: 10 } })
    expect(await processFiscalDocuments(b.db, 't', { production: false, now: 0 })).toMatchObject({ issued: 1 })
    expect(b.updates[0]).toMatchObject({ prefix: 'FE', number: 10, full_number: 'FE10' })
    expect(b.updates[1]).toMatchObject({ status: 'issued', provider: 'simulado', provider_ref: 'SIM-FE10' })
  })
  it('en producción el simulado no emite', async () => {
    ;(getActiveInstance as jest.Mock).mockResolvedValue({ provider: 'simulado', credentials: {} })
    const { db, updates } = fakeDb({ docs: [{ id: 1, order_id: 7, doc_type: 'invoice', attempts: 0 }], settings: settingsRow, order: order as unknown as Row, alloc: { ok: true, range_id: 3, prefix: 'FE', number: 10 } })
    expect(await processFiscalDocuments(db, 't', { production: true, now: 0 })).toMatchObject({ waiting: 1, issued: 0 })
    expect(String(updates[0].last_error)).toMatch(/no está disponible/)
  })
  it('facturación apagada: no procesa', async () => {
    const { db } = fakeDb({ docs: [{ id: 1 }], settings: { ...settingsRow, enabled: false }, order: null, alloc: null })
    expect(await processFiscalDocuments(db, 't', { production: false })).toMatchObject({ processed: 0 })
  })
})
