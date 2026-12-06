/**
 * E6 · HU-166 · Contrato agnóstico de facturación electrónica.
 *
 * Merkiai arma un `FiscalDocument` canónico (queries/einvoicing.ts) y lo entrega a
 * un proveedor tecnológico. Cada proveedor real traduce el documento a su API,
 * firma/valida/envía a la autoridad fiscal y devuelve el resultado normalizado.
 * Agregar un proveedor = una clase que implemente `InvoicingProvider` + una
 * entrada en `INVOICING_PROVIDERS` (registry) + un caso en `getInvoicingProvider`.
 */
import { createHash } from 'crypto'

export type FiscalDocType = 'invoice' | 'pos_ticket' | 'credit_note'

export interface FiscalParty {
  name: string
  docType: string
  docNumber: string
  dv?: string | null
  email?: string | null
  phone?: string | null
  address?: string | null
  city?: string | null
  cityCode?: string | null
  regime?: string | null
  responsibilities?: string[]
}

export interface FiscalLine {
  description: string
  sku?: string | null
  qty: number
  /** Precio unitario SIN impuesto. */
  unitPrice: number
  /** Porcentaje (19 = 19 %). */
  taxRate: number
  taxAmount: number
  /** Total de la línea CON impuesto. */
  total: number
}

export interface FiscalDocument {
  docType: FiscalDocType
  prefix: string
  number: number
  fullNumber: string
  resolutionNumber?: string | null
  issueDate: string
  currency: string
  orderRef: string
  seller: FiscalParty
  buyer: FiscalParty
  lines: FiscalLine[]
  totals: { base: number; tax: number; total: number; discount: number }
  payment: { method: string; paid: boolean }
  /** Nota crédito: documento que corrige y motivo. */
  related?: { fullNumber: string; cufe?: string | null; reason: string } | null
}

export type EmitResult =
  | { status: 'issued'; providerRef: string; cufe: string; pdfUrl?: string | null; qrData?: string | null; raw?: Record<string, unknown> }
  /** Aceptado por el proveedor pero sin respuesta final de la autoridad: se consulta luego. */
  | { status: 'pending'; providerRef: string; raw?: Record<string, unknown> }
  /** Rechazo de negocio (datos inválidos): no se reintenta hasta corregir. */
  | { status: 'rejected'; message: string; raw?: Record<string, unknown> }
  /** Falla transitoria (red, caída): se reintenta con espera creciente. */
  | { status: 'error'; message: string }

export interface InvoicingProvider {
  readonly name: string
  emit(doc: FiscalDocument): Promise<EmitResult>
  /** Consulta el estado de un documento `pending`. */
  status(providerRef: string): Promise<EmitResult>
  /** Verifica credenciales (botón «Verificar» del panel). */
  verify(): Promise<{ ok: boolean; message?: string }>
}

/** Proveedor de pruebas: valida y «emite» sin enviar a la autoridad fiscal. */
export class SimulatedInvoicingProvider implements InvoicingProvider {
  readonly name = 'simulado'
  async emit(doc: FiscalDocument): Promise<EmitResult> {
    const problems = validateFiscalDocument(doc)
    if (problems.length) return { status: 'rejected', message: problems.join('; ') }
    const cufe = createHash('sha384').update(JSON.stringify([doc.fullNumber, doc.issueDate, doc.totals, doc.seller.docNumber, doc.buyer.docNumber])).digest('hex')
    return { status: 'issued', providerRef: `SIM-${doc.fullNumber}`, cufe, pdfUrl: null, qrData: `SIMULADO:${doc.fullNumber}:${cufe.slice(0, 16)}` }
  }
  async status(providerRef: string): Promise<EmitResult> {
    return { status: 'issued', providerRef, cufe: createHash('sha384').update(providerRef).digest('hex') }
  }
  async verify() { return { ok: true, message: 'Proveedor simulado: no envía documentos a la autoridad fiscal.' } }
}

/**
 * Proveedor según la instancia activa. `simulado` se niega en producción para que
 * nunca se crea emitida una factura que no existe ante la autoridad fiscal.
 */
export function getInvoicingProvider(input: { provider: string; credentials?: Record<string, unknown>; production: boolean }): InvoicingProvider | null {
  switch (input.provider) {
    case 'simulado':
      return input.production ? null : new SimulatedInvoicingProvider()
    default:
      return null
  }
}

const round2 = (n: number) => Math.round(n * 100) / 100

/** Reglas mínimas comunes a cualquier proveedor. PURA. */
export function validateFiscalDocument(doc: FiscalDocument): string[] {
  const out: string[] = []
  if (!doc.seller.docNumber || !doc.seller.name) out.push('Faltan los datos fiscales del emisor')
  if (!doc.buyer.docNumber || !doc.buyer.name) out.push('Faltan los datos del comprador')
  if (!doc.lines.length) out.push('El documento no tiene líneas')
  if (!(doc.number > 0)) out.push('Sin número asignado')
  const sum = round2(doc.lines.reduce((s, l) => s + l.total, 0))
  if (Math.abs(sum - doc.totals.total) > 0.01 * Math.max(1, doc.lines.length)) out.push('La suma de las líneas no coincide con el total')
  if (doc.docType === 'credit_note' && !doc.related) out.push('La nota crédito debe referenciar el documento que corrige')
  return out
}
