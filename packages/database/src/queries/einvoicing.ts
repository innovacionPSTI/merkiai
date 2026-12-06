/**
 * E6 · HU-166 (F1) · Facturación electrónica agnóstica al proveedor.
 *
 * Reglas puras (NIT y dígito de verificación, tipo de documento, documento
 * canónico con impuestos por línea, estado de la numeración, datos del comprador)
 * + persistencia (datos fiscales, rangos, documentos) + el trabajador que numera
 * y entrega cada documento al proveedor activo (`integration_instances`, kind
 * 'invoicing'). El proveedor concreto vive en providers/invoicing.
 *
 * Impuestos: mientras no exista el motor por producto (HU-149) cada línea usa la
 * tarifa `tax_rate` del ítem si viene en el pedido o, si no, la tarifa por
 * defecto de la tienda (`default_tax_rate`), con precios con o sin impuesto
 * incluido según `prices_include_tax`. El envío es una línea más.
 */
import type { Db } from '../client'
import { sealCredentials } from '../lib/secret-box'
import { getActiveInstance } from './integration-instances'
import {
  getInvoicingProvider, validateFiscalDocument,
  type FiscalDocType, type FiscalDocument, type FiscalLine, type FiscalParty, type EmitResult,
} from '../providers/invoicing/index'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any

// ── Datos fiscales ───────────────────────────────────────────────────────────

export interface FiscalSettings {
  enabled: boolean
  autoEmit: boolean
  legalName: string
  taxId: string
  taxIdDv: string
  taxRegime: string
  taxResponsibilities: string[]
  address: string
  city: string
  cityCode: string
  email: string
  phone: string
  defaultTaxRate: number
  pricesIncludeTax: boolean
  uvtValue: number | null
  posMaxUvt: number
}

export const DEFAULT_FISCAL_SETTINGS: FiscalSettings = {
  enabled: false, autoEmit: true, legalName: '', taxId: '', taxIdDv: '', taxRegime: '', taxResponsibilities: [],
  address: '', city: '', cityCode: '', email: '', phone: '', defaultTaxRate: 19, pricesIncludeTax: true, uvtValue: null, posMaxUvt: 5,
}

/** Dígito de verificación del NIT (algoritmo de módulo 11 con pesos primos). PURA. */
export function nitCheckDigit(nit: string): string | null {
  const digits = nit.replace(/\D/g, '')
  if (!digits || digits.length > 15) return null
  const weights = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71]
  let sum = 0
  for (let i = 0; i < digits.length; i++) sum += Number(digits[digits.length - 1 - i]) * weights[i]
  const r = sum % 11
  return String(r > 1 ? 11 - r : r)
}

const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/** Valida lo que llega del panel. PURA. Activar exige los datos mínimos del emisor. */
export function normalizeFiscalSettings(input: Record<string, unknown>): { ok: true; value: FiscalSettings } | { ok: false; error: string } {
  const taxId = str(input.taxId, 20).replace(/[^\d]/g, '')
  const taxIdDv = str(input.taxIdDv, 1)
  const rate = input.defaultTaxRate === undefined || input.defaultTaxRate === '' ? 19 : Number(input.defaultTaxRate)
  const uvt = input.uvtValue === null || input.uvtValue === '' || input.uvtValue === undefined ? null : Number(input.uvtValue)
  const posMaxUvt = input.posMaxUvt === undefined ? 5 : Number(input.posMaxUvt)
  const email = str(input.email, 120)
  const v: FiscalSettings = {
    enabled: input.enabled === true,
    autoEmit: input.autoEmit !== false,
    legalName: str(input.legalName), taxId, taxIdDv,
    taxRegime: str(input.taxRegime, 60),
    taxResponsibilities: Array.isArray(input.taxResponsibilities) ? input.taxResponsibilities.map((x) => str(x, 20)).filter(Boolean).slice(0, 20) : [],
    address: str(input.address), city: str(input.city, 80), cityCode: str(input.cityCode, 10),
    email, phone: str(input.phone, 30),
    defaultTaxRate: rate, pricesIncludeTax: input.pricesIncludeTax !== false, uvtValue: uvt, posMaxUvt,
  }
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) return { ok: false, error: 'La tarifa de impuesto por defecto debe estar entre 0 y 100.' }
  if (uvt !== null && !(Number.isInteger(uvt) && uvt > 0)) return { ok: false, error: 'El valor de la UVT debe ser un entero mayor que 0.' }
  if (!(Number.isFinite(posMaxUvt) && posMaxUvt > 0)) return { ok: false, error: 'El tope del tiquete POS (en UVT) debe ser mayor que 0.' }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return { ok: false, error: 'El correo de facturación no es válido.' }
  if (taxId && taxIdDv && nitCheckDigit(taxId) !== taxIdDv) return { ok: false, error: 'El dígito de verificación no corresponde al NIT.' }
  if (v.enabled) {
    const missing = [!v.legalName && 'razón social', !v.taxId && 'NIT', !v.taxIdDv && 'dígito de verificación', !v.address && 'dirección', !v.city && 'ciudad', !v.email && 'correo'].filter(Boolean)
    if (missing.length) return { ok: false, error: `Para activar la facturación completa: ${missing.join(', ')}.` }
  }
  return { ok: true, value: v }
}

function settingsFromRow(r: Record<string, unknown> | null): FiscalSettings {
  if (!r) return { ...DEFAULT_FISCAL_SETTINGS }
  return {
    enabled: r.enabled === true, autoEmit: r.auto_emit !== false,
    legalName: String(r.legal_name ?? ''), taxId: String(r.tax_id ?? ''), taxIdDv: String(r.tax_id_dv ?? ''),
    taxRegime: String(r.tax_regime ?? ''), taxResponsibilities: (r.tax_responsibilities as string[] | null) ?? [],
    address: String(r.address ?? ''), city: String(r.city ?? ''), cityCode: String(r.city_code ?? ''),
    email: String(r.email ?? ''), phone: String(r.phone ?? ''),
    defaultTaxRate: Number(r.default_tax_rate ?? 19), pricesIncludeTax: r.prices_include_tax !== false,
    uvtValue: r.uvt_value == null ? null : Number(r.uvt_value), posMaxUvt: Number(r.pos_max_uvt ?? 5),
  }
}

export async function getFiscalSettings(db: Db, tenantId: string): Promise<FiscalSettings> {
  const { data, error } = await t(db).from('fiscal_settings').select('*').eq('tenant_id', tenantId).maybeSingle()
  return error ? { ...DEFAULT_FISCAL_SETTINGS } : settingsFromRow(data)
}

export async function saveFiscalSettings(db: Db, tenantId: string, s: FiscalSettings): Promise<void> {
  const { error } = await t(db).from('fiscal_settings').upsert({
    tenant_id: tenantId, enabled: s.enabled, auto_emit: s.autoEmit, legal_name: s.legalName, tax_id: s.taxId, tax_id_dv: s.taxIdDv,
    tax_regime: s.taxRegime, tax_responsibilities: s.taxResponsibilities, address: s.address, city: s.city, city_code: s.cityCode,
    email: s.email, phone: s.phone, default_tax_rate: s.defaultTaxRate, prices_include_tax: s.pricesIncludeTax,
    uvt_value: s.uvtValue, pos_max_uvt: s.posMaxUvt, updated_at: new Date().toISOString(),
  }, { onConflict: 'tenant_id' })
  if (error) throw new Error('No se pudieron guardar los datos fiscales.')
}

// ── Numeración ───────────────────────────────────────────────────────────────

export interface NumberingRange {
  id: number
  docType: FiscalDocType
  prefix: string
  resolutionNumber: string | null
  rangeFrom: number
  rangeTo: number
  nextNumber: number
  validFrom: string | null
  validTo: string | null
  active: boolean
  hasTechnicalKey: boolean
}

export const FISCAL_DOC_TYPES: Record<FiscalDocType, string> = {
  invoice: 'Factura electrónica de venta',
  pos_ticket: 'Documento equivalente (tiquete POS)',
  credit_note: 'Nota crédito',
}

export type RangeInput = Omit<NumberingRange, 'id' | 'nextNumber' | 'hasTechnicalKey'> & { technicalKey: string }

export function normalizeRangeInput(input: Record<string, unknown>): { ok: true; value: RangeInput } | { ok: false; error: string } {
  const docType = input.docType as FiscalDocType
  if (!(docType in FISCAL_DOC_TYPES)) return { ok: false, error: 'Tipo de documento inválido.' }
  const prefix = str(input.prefix, 10).toUpperCase()
  if (prefix && !/^[A-Z0-9]{1,10}$/.test(prefix)) return { ok: false, error: 'El prefijo solo admite letras y números (máx. 10).' }
  const from = Number(input.rangeFrom), to = Number(input.rangeTo)
  if (!(Number.isInteger(from) && from > 0 && Number.isInteger(to) && to >= from)) return { ok: false, error: 'El rango debe ser de enteros positivos (desde ≤ hasta).' }
  const date = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null)
  const validFrom = date(input.validFrom), validTo = date(input.validTo)
  if (validFrom && validTo && validTo < validFrom) return { ok: false, error: 'La vigencia termina antes de empezar.' }
  return { ok: true, value: { docType, prefix, resolutionNumber: str(input.resolutionNumber, 40) || null, rangeFrom: from, rangeTo: to, validFrom, validTo, active: input.active !== false, technicalKey: str(input.technicalKey, 200) } }
}

export type RangeAlert = 'expired' | 'not_started' | 'exhausted' | 'low' | 'expiring' | null

/** Estado de un rango: restantes, % usado y alerta. PURA. */
export function rangeStatus(r: Pick<NumberingRange, 'rangeFrom' | 'rangeTo' | 'nextNumber' | 'validFrom' | 'validTo'>, today = new Date().toISOString().slice(0, 10)) {
  const size = r.rangeTo - r.rangeFrom + 1
  const used = Math.max(0, r.nextNumber - r.rangeFrom)
  const remaining = Math.max(0, r.rangeTo - r.nextNumber + 1)
  const pctUsed = size ? Math.round((used / size) * 100) : 100
  const daysLeft = r.validTo ? Math.floor((Date.parse(r.validTo) - Date.parse(today)) / 86400000) : null
  let alert: RangeAlert = null
  if (r.validTo && r.validTo < today) alert = 'expired'
  else if (r.validFrom && r.validFrom > today) alert = 'not_started'
  else if (remaining === 0) alert = 'exhausted'
  else if (pctUsed >= 80) alert = 'low'
  else if (daysLeft !== null && daysLeft <= 30) alert = 'expiring'
  return { size, used, remaining, pctUsed, daysLeft, alert }
}

const rangeFromRow = (r: Record<string, unknown>): NumberingRange => ({
  id: Number(r.id), docType: r.doc_type as FiscalDocType, prefix: String(r.prefix ?? ''), resolutionNumber: (r.resolution_number as string) ?? null,
  rangeFrom: Number(r.range_from), rangeTo: Number(r.range_to), nextNumber: Number(r.next_number),
  validFrom: (r.valid_from as string) ?? null, validTo: (r.valid_to as string) ?? null, active: r.active === true,
  hasTechnicalKey: !!r.secrets && Object.keys(r.secrets as object).length > 0,
})

export async function listNumberingRanges(db: Db, tenantId: string): Promise<NumberingRange[]> {
  const { data } = await t(db).from('fiscal_numbering_ranges').select('id, doc_type, prefix, resolution_number, range_from, range_to, next_number, valid_from, valid_to, active, secrets').eq('tenant_id', tenantId).order('id', { ascending: false })
  return ((data ?? []) as Array<Record<string, unknown>>).map(rangeFromRow)
}

export async function createNumberingRange(db: Db, tenantId: string, v: RangeInput): Promise<NumberingRange> {
  const { data, error } = await t(db).from('fiscal_numbering_ranges').insert({
    tenant_id: tenantId, doc_type: v.docType, prefix: v.prefix, resolution_number: v.resolutionNumber,
    range_from: v.rangeFrom, range_to: v.rangeTo, next_number: v.rangeFrom, valid_from: v.validFrom, valid_to: v.validTo, active: v.active,
    secrets: v.technicalKey ? sealCredentials({ technical_key: v.technicalKey }) : {},
  }).select('id, doc_type, prefix, resolution_number, range_from, range_to, next_number, valid_from, valid_to, active, secrets').single()
  if (error) throw new Error('No se pudo guardar la numeración.')
  return rangeFromRow(data)
}

export async function setNumberingRangeActive(db: Db, tenantId: string, id: number, active: boolean): Promise<void> {
  const { error } = await t(db).from('fiscal_numbering_ranges').update({ active }).eq('tenant_id', tenantId).eq('id', id)
  if (error) throw new Error('No se pudo actualizar la numeración.')
}

export async function allocateFiscalNumber(db: Db, tenantId: string, docType: FiscalDocType): Promise<{ rangeId: number; prefix: string; number: number; resolutionNumber: string | null } | null> {
  const { data, error } = await t(db).rpc('allocate_fiscal_number', { p_tenant: tenantId, p_doc_type: docType })
  if (error || !data || (data as { ok?: boolean }).ok !== true) return null
  const d = data as Record<string, unknown>
  return { rangeId: Number(d.range_id), prefix: String(d.prefix ?? ''), number: Number(d.number), resolutionNumber: (d.resolution_number as string) ?? null }
}

// ── Comprador y documento canónico ───────────────────────────────────────────

export const BUYER_DOC_TYPES = { CC: 'Cédula de ciudadanía', NIT: 'NIT', CE: 'Cédula de extranjería', PP: 'Pasaporte', TI: 'Tarjeta de identidad', DIE: 'Documento de identificación extranjero' } as const
export type BuyerDocType = keyof typeof BUYER_DOC_TYPES

export interface OrderBilling {
  wants_invoice: boolean
  doc_type?: BuyerDocType
  doc_number?: string
  dv?: string | null
  name?: string
  email?: string
  phone?: string | null
  address?: string | null
  city?: string | null
}

/** Consumidor final cuando el comprador no pide factura con sus datos. */
export const FINAL_CONSUMER = { docType: 'CC', docNumber: '222222222222', name: 'Consumidor final' } as const

/** Valida los datos de facturación del checkout. PURA. `null` = no pidió factura con datos. */
export function normalizeOrderBilling(input: unknown): { ok: true; value: OrderBilling | null } | { ok: false; error: string } {
  if (!input || typeof input !== 'object') return { ok: true, value: null }
  const b = input as Record<string, unknown>
  if (b.wants_invoice !== true) return { ok: true, value: null }
  const docType = b.doc_type as BuyerDocType
  if (!(docType in BUYER_DOC_TYPES)) return { ok: false, error: 'Elige el tipo de documento para la factura.' }
  const docNumber = str(b.doc_number, 20).replace(/[^\dA-Za-z]/g, '')
  if (docNumber.length < 3) return { ok: false, error: 'Escribe el número de documento para la factura.' }
  const name = str(b.name, 150)
  if (name.length < 2) return { ok: false, error: 'Escribe el nombre o la razón social para la factura.' }
  const email = str(b.email, 120)
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return { ok: false, error: 'Escribe un correo válido para recibir la factura.' }
  const dv = docType === 'NIT' ? (str(b.dv, 1) || nitCheckDigit(docNumber)) : null
  if (docType === 'NIT' && dv !== nitCheckDigit(docNumber)) return { ok: false, error: 'El dígito de verificación no corresponde al NIT.' }
  return { ok: true, value: { wants_invoice: true, doc_type: docType, doc_number: docNumber, dv, name, email, phone: str(b.phone, 30) || null, address: str(b.address) || null, city: str(b.city, 80) || null } }
}

export interface InvoiceableOrder {
  id: number
  order_number: string
  created_at: string
  currency?: string | null
  total: number
  shipping_cost?: number | null
  discount?: number | null
  payment_method?: string | null
  payment_status?: string | null
  customer_name?: string | null
  customer_email?: string | null
  customer_phone?: string | null
  billing?: OrderBilling | null
  items?: Array<{ product_name?: string; variant_label?: string; qty?: number; price?: number; sku?: string; tax_rate?: number }> | null
}

/** Tipo de documento: tiquete POS solo en mostrador, bajo el tope y sin pedir factura. PURA. */
export function decideFiscalDocType(order: Pick<InvoiceableOrder, 'total' | 'billing'>, s: Pick<FiscalSettings, 'uvtValue' | 'posMaxUvt'>, channel: 'web' | 'pos' = 'web'): FiscalDocType {
  if (channel !== 'pos' || order.billing?.wants_invoice) return 'invoice'
  if (!s.uvtValue) return 'invoice'
  return order.total <= s.posMaxUvt * s.uvtValue ? 'pos_ticket' : 'invoice'
}

const r2 = (n: number) => Math.round(n * 100) / 100

/**
 * Líneas con impuesto: el descuento se reparte en proporción, el envío es una
 * línea y el redondeo se ajusta en la última para que la suma sea el total. PURA.
 */
export function buildFiscalLines(order: InvoiceableOrder, s: Pick<FiscalSettings, 'defaultTaxRate' | 'pricesIncludeTax'>): FiscalLine[] {
  const raw = (order.items ?? []).filter((i) => (i.qty ?? 0) > 0).map((i) => ({
    description: [i.product_name, i.variant_label].filter(Boolean).join(' · ') || 'Producto',
    sku: i.sku ?? null, qty: Number(i.qty), gross: Number(i.price ?? 0) * Number(i.qty), rate: Number.isFinite(i.tax_rate) ? Number(i.tax_rate) : s.defaultTaxRate,
  }))
  const shipping = Number(order.shipping_cost ?? 0)
  if (shipping > 0) raw.push({ description: 'Envío', sku: null, qty: 1, gross: shipping, rate: s.defaultTaxRate })
  const goods = raw.reduce((n, l) => n + l.gross, 0)
  const target = Number(order.total)
  const factor = goods > 0 ? target / goods : 0
  const lines: FiscalLine[] = raw.map((l) => {
    const total = r2(l.gross * factor)
    const base = s.pricesIncludeTax ? total / (1 + l.rate / 100) : total
    const tax = s.pricesIncludeTax ? total - base : base * (l.rate / 100)
    return { description: l.description, sku: l.sku, qty: l.qty, unitPrice: r2(base / l.qty), taxRate: l.rate, taxAmount: r2(tax), total: s.pricesIncludeTax ? total : r2(base + tax) }
  })
  if (lines.length && s.pricesIncludeTax) {
    const diff = r2(target - lines.reduce((n, l) => n + l.total, 0))
    if (diff) { const last = lines[lines.length - 1]; last.total = r2(last.total + diff) }
  }
  return lines
}

export function sellerParty(s: FiscalSettings): FiscalParty {
  return { name: s.legalName, docType: 'NIT', docNumber: s.taxId, dv: s.taxIdDv, email: s.email, phone: s.phone, address: s.address, city: s.city, cityCode: s.cityCode, regime: s.taxRegime, responsibilities: s.taxResponsibilities }
}

export function buyerParty(order: InvoiceableOrder): FiscalParty {
  const b = order.billing
  if (b?.wants_invoice && b.doc_number && b.name) {
    return { name: b.name, docType: b.doc_type ?? 'CC', docNumber: b.doc_number, dv: b.dv ?? null, email: b.email ?? order.customer_email ?? null, phone: b.phone ?? order.customer_phone ?? null, address: b.address ?? null, city: b.city ?? null }
  }
  return { ...FINAL_CONSUMER, email: order.customer_email ?? null, phone: order.customer_phone ?? null }
}

/** Documento canónico listo para cualquier proveedor. PURA. */
export function buildFiscalDocument(input: {
  order: InvoiceableOrder; settings: FiscalSettings; docType: FiscalDocType
  numbering: { prefix: string; number: number; resolutionNumber?: string | null }; issueDate?: string
  related?: FiscalDocument['related']
}): FiscalDocument {
  const lines = buildFiscalLines(input.order, input.settings)
  const total = r2(lines.reduce((n, l) => n + l.total, 0))
  const tax = r2(lines.reduce((n, l) => n + l.taxAmount, 0))
  return {
    docType: input.docType, prefix: input.numbering.prefix, number: input.numbering.number,
    fullNumber: `${input.numbering.prefix}${input.numbering.number}`, resolutionNumber: input.numbering.resolutionNumber ?? null,
    issueDate: input.issueDate ?? new Date().toISOString(), currency: (input.order.currency || 'COP').toUpperCase(), orderRef: input.order.order_number,
    seller: sellerParty(input.settings), buyer: buyerParty(input.order), lines,
    totals: { base: r2(total - tax), tax, total, discount: Number(input.order.discount ?? 0) },
    payment: { method: input.order.payment_method ?? 'other', paid: input.order.payment_status === 'approved' },
    related: input.related ?? null,
  }
}

/**
 * Pedido «escalado» al monto de la nota crédito: mismas líneas en proporción,
 * de modo que los impuestos se reversan con las mismas tarifas. PURA.
 */
export function creditNoteSource(order: InvoiceableOrder, amount: number): InvoiceableOrder {
  const total = Number(order.total)
  if (!(total > 0) || amount >= total) return order
  return { ...order, total: Math.round(amount * 100) / 100 }
}

// ── Documentos y trabajador de emisión ───────────────────────────────────────

export type FiscalDocStatus = 'pending' | 'issued' | 'rejected' | 'error' | 'voided'
export interface FiscalDocumentRow {
  id: number; order_id: number | null; doc_type: FiscalDocType; full_number: string | null; status: FiscalDocStatus
  provider: string | null; cufe: string | null; pdf_url: string | null; attempts: number; last_error: string | null
  created_at: string; issued_at: string | null; order_number?: string | null
}

export const FISCAL_RETRY_DELAYS_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 3600_000, 12 * 3600_000]
export const fiscalNextAttempt = (attempts: number, now = Date.now()) =>
  attempts >= FISCAL_RETRY_DELAYS_MS.length ? null : new Date(now + FISCAL_RETRY_DELAYS_MS[attempts]).toISOString()

/** Respuesta del proveedor sin datos que no deben guardarse (credenciales, firmas). PURA. */
export function sanitizeProviderResponse(raw: Record<string, unknown> | undefined): Record<string, unknown> | null {
  if (!raw) return null
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(raw)) {
    if (/token|secret|password|key|signature|certificate/i.test(k)) continue
    out[k] = typeof v === 'string' ? v.slice(0, 2000) : v
  }
  return out
}

export async function listFiscalDocuments(db: Db, tenantId: string, opts: { status?: FiscalDocStatus; limit?: number } = {}): Promise<FiscalDocumentRow[]> {
  let q = t(db).from('fiscal_documents').select('id, order_id, doc_type, full_number, status, provider, cufe, pdf_url, attempts, last_error, created_at, issued_at')
    .eq('tenant_id', tenantId).order('id', { ascending: false }).limit(Math.min(opts.limit ?? 50, 200))
  if (opts.status) q = q.eq('status', opts.status)
  const { data } = await q
  const rows = (data ?? []) as FiscalDocumentRow[]
  const ids = [...new Set(rows.map((r) => r.order_id).filter(Boolean))] as number[]
  if (ids.length) {
    const { data: os } = await t(db).from('orders').select('id, order_number').eq('tenant_id', tenantId).in('id', ids)
    const m = new Map(((os ?? []) as Array<{ id: number; order_number: string }>).map((o) => [o.id, o.order_number]))
    for (const r of rows) r.order_number = r.order_id ? m.get(r.order_id) ?? null : null
  }
  return rows
}

/** Encola manualmente un pedido pagado (p. ej. de antes de activar). */
export async function enqueueFiscalDocument(db: Db, tenantId: string, orderId: number): Promise<void> {
  const { error } = await t(db).from('fiscal_documents').insert({ tenant_id: tenantId, order_id: orderId, doc_type: 'invoice' })
  if (error && !String(error.message ?? '').includes('duplicate')) throw new Error('No se pudo encolar el documento.')
}

/** Reintenta un documento con error o rechazado (tras corregir datos). */
export async function retryFiscalDocument(db: Db, tenantId: string, id: number): Promise<void> {
  const { error } = await t(db).from('fiscal_documents').update({ status: 'pending', next_attempt_at: new Date().toISOString(), last_error: null })
    .eq('tenant_id', tenantId).eq('id', id).in('status', ['error', 'rejected'])
  if (error) throw new Error('No se pudo reintentar.')
}

const ORDER_FIELDS = 'id, order_number, created_at, currency, total, shipping_cost, discount, payment_method, payment_status, status, customer_name, customer_email, customer_phone, billing, items'

/**
 * Procesa los documentos pendientes de una tienda: numera (si falta), arma el
 * documento canónico, lo entrega al proveedor activo y guarda el resultado.
 * Sin proveedor activo o sin numeración, los documentos esperan con el motivo.
 */
export async function processFiscalDocuments(db: Db, tenantId: string, opts: { production: boolean; limit?: number; now?: number }): Promise<{ processed: number; issued: number; waiting: number; failed: number }> {
  const now = opts.now ?? Date.now()
  const out = { processed: 0, issued: 0, waiting: 0, failed: 0 }
  const settings = await getFiscalSettings(db, tenantId)
  if (!settings.enabled) return out
  const { data: due } = await t(db).from('fiscal_documents').select('id, order_id, doc_type, range_id, prefix, number, attempts, provider_ref, status, amount, related_document_id, reason')
    .eq('tenant_id', tenantId).eq('status', 'pending').lte('next_attempt_at', new Date(now).toISOString()).order('id').limit(opts.limit ?? 20)
  const docs = (due ?? []) as Array<{ id: number; order_id: number | null; doc_type: FiscalDocType; range_id: number | null; prefix: string | null; number: number | null; attempts: number; provider_ref: string | null; amount?: number | null; related_document_id?: number | null; reason?: string | null }>
  if (!docs.length) return out

  const instance = await getActiveInstance(db, tenantId, 'invoicing').catch(() => null)
  const provider = instance ? getInvoicingProvider({ provider: instance.provider, credentials: instance.credentials, production: opts.production }) : null
  const wait = async (id: number, msg: string) => {
    await t(db).from('fiscal_documents').update({ last_error: msg, next_attempt_at: new Date(now + 30 * 60_000).toISOString() }).eq('tenant_id', tenantId).eq('id', id)
    out.waiting++
  }

  for (const d of docs) {
    out.processed++
    if (!provider) { await wait(d.id, instance ? 'El proveedor configurado no está disponible en este ambiente.' : 'Sin proveedor de facturación activo.'); continue }
    const { data: order } = await t(db).from('orders').select(ORDER_FIELDS).eq('tenant_id', tenantId).eq('id', d.order_id).maybeSingle()
    if (!order) { await t(db).from('fiscal_documents').update({ status: 'rejected', last_error: 'Pedido no encontrado.' }).eq('tenant_id', tenantId).eq('id', d.id); out.failed++; continue }
    if ((order as { status?: string }).status === 'cancelled') { await t(db).from('fiscal_documents').update({ status: 'voided', last_error: 'Pedido cancelado antes de emitir.' }).eq('tenant_id', tenantId).eq('id', d.id); continue }

    let numbering = d.number ? { rangeId: d.range_id, prefix: d.prefix ?? '', number: d.number, resolutionNumber: null as string | null } : null
    if (!numbering) {
      const alloc = await allocateFiscalNumber(db, tenantId, d.doc_type)
      if (!alloc) { await wait(d.id, 'No hay numeración vigente con consecutivos disponibles para este tipo de documento.'); continue }
      numbering = alloc
      await t(db).from('fiscal_documents').update({ range_id: alloc.rangeId, prefix: alloc.prefix, number: alloc.number, full_number: `${alloc.prefix}${alloc.number}` }).eq('tenant_id', tenantId).eq('id', d.id)
    }

    // HU-107b · nota crédito: por el monto reembolsado y referenciando la factura que corrige.
    let related: FiscalDocument['related'] = null
    let source = order as InvoiceableOrder
    if (d.doc_type === 'credit_note') {
      const { data: inv } = await t(db).from('fiscal_documents').select('full_number, cufe, status').eq('tenant_id', tenantId).eq('id', d.related_document_id).maybeSingle()
      if (!inv || (inv as { status: string }).status !== 'issued') { await wait(d.id, 'La factura que corrige esta nota crédito aún no está emitida.'); continue }
      related = { fullNumber: String((inv as { full_number: string }).full_number), cufe: (inv as { cufe: string | null }).cufe, reason: d.reason ?? 'Devolución' }
      if (d.amount) source = creditNoteSource(source, Number(d.amount))
    }
    const doc = buildFiscalDocument({ order: source, settings, docType: d.doc_type, numbering, related })
    const problems = validateFiscalDocument(doc)
    let res: EmitResult
    if (problems.length) res = { status: 'rejected', message: problems.join('; ') }
    else {
      try { res = d.provider_ref ? await provider.status(d.provider_ref) : await provider.emit(doc) }
      catch (e) { res = { status: 'error', message: e instanceof Error ? e.message.slice(0, 300) : 'Falla del proveedor' } }
    }

    const attempts = d.attempts + 1
    const base = { attempts, provider: provider.name, payload: doc }
    if (res.status === 'issued') {
      await t(db).from('fiscal_documents').update({ ...base, status: 'issued', provider_ref: res.providerRef, cufe: res.cufe, pdf_url: res.pdfUrl ?? null, qr_data: res.qrData ?? null, response: sanitizeProviderResponse(res.raw), last_error: null, issued_at: new Date(now).toISOString() }).eq('tenant_id', tenantId).eq('id', d.id)
      out.issued++
    } else if (res.status === 'pending') {
      await t(db).from('fiscal_documents').update({ ...base, provider_ref: res.providerRef, response: sanitizeProviderResponse(res.raw), next_attempt_at: new Date(now + 5 * 60_000).toISOString(), last_error: 'En validación por la autoridad fiscal.' }).eq('tenant_id', tenantId).eq('id', d.id)
      out.waiting++
    } else if (res.status === 'rejected') {
      await t(db).from('fiscal_documents').update({ ...base, status: 'rejected', response: sanitizeProviderResponse(res.raw), last_error: res.message.slice(0, 500) }).eq('tenant_id', tenantId).eq('id', d.id)
      out.failed++
    } else {
      const next = fiscalNextAttempt(attempts - 1, now)
      await t(db).from('fiscal_documents').update({ ...base, status: next ? 'pending' : 'error', next_attempt_at: next ?? new Date(now).toISOString(), last_error: res.message.slice(0, 500) }).eq('tenant_id', tenantId).eq('id', d.id)
      out.failed++
    }
  }
  return out
}

/** Tiendas con documentos pendientes vencidos (para el barrido periódico). */
export async function listTenantsWithPendingFiscalDocs(db: Db, now = new Date()): Promise<string[]> {
  const { data } = await t(db).from('fiscal_documents').select('tenant_id').eq('status', 'pending').lte('next_attempt_at', now.toISOString()).limit(5000)
  return [...new Set(((data ?? []) as Array<{ tenant_id: string }>).map((r) => r.tenant_id))]
}

/** Resumen para el panel: conteo por estado + alertas de numeración. */
export async function getFiscalOverview(db: Db, tenantId: string, today = new Date().toISOString().slice(0, 10)) {
  const [{ data: docs }, ranges] = await Promise.all([
    t(db).from('fiscal_documents').select('status').eq('tenant_id', tenantId).limit(50_000),
    listNumberingRanges(db, tenantId),
  ])
  const counts: Record<FiscalDocStatus, number> = { pending: 0, issued: 0, rejected: 0, error: 0, voided: 0 }
  for (const d of (docs ?? []) as Array<{ status: FiscalDocStatus }>) counts[d.status] = (counts[d.status] ?? 0) + 1
  const alerts = ranges.filter((r) => r.active).map((r) => ({ range: r, ...rangeStatus(r, today) })).filter((x) => x.alert)
  const usable = (r: NumberingRange) => r.active && !['expired', 'exhausted', 'not_started'].includes(rangeStatus(r, today).alert ?? '')
  return { counts, alerts, hasInvoiceRange: ranges.some((r) => r.docType === 'invoice' && usable(r)) }
}
