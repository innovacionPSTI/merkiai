/**
 * E22 · HU-330 · Eventos de conversión hacia los píxeles cargados.
 *
 * Los píxeles solo existen si el visitante dio consentimiento (TrackingScripts);
 * sin consentimiento `track` no hace nada. Nunca se envían datos personales
 * (ni correo ni nombre): solo valor, moneda e identificadores de contenido.
 */

export type ConversionEvent = 'Lead' | 'InitiateCheckout' | 'Purchase'

export interface ConversionData {
  value?: number
  currency?: string
  /** Número de pedido (Purchase) — sirve para deduplicar. */
  transactionId?: string
  /** Nombre del formulario/trámite (Lead). */
  source?: string
  items?: number
}

type W = Window & {
  gtag?: (...a: unknown[]) => void
  fbq?: (...a: unknown[]) => void
  lintrk?: (...a: unknown[]) => void
  clarity?: (...a: unknown[]) => void
}

const GA4_NAMES: Record<ConversionEvent, string> = { Lead: 'generate_lead', InitiateCheckout: 'begin_checkout', Purchase: 'purchase' }

/** Payload GA4 equivalente al evento. PURO. */
export function ga4Payload(event: ConversionEvent, d: ConversionData): Record<string, unknown> {
  const p: Record<string, unknown> = {}
  if (d.value != null) p.value = d.value
  if (d.currency) p.currency = d.currency
  if (event === 'Purchase' && d.transactionId) p.transaction_id = d.transactionId
  if (event === 'Lead' && d.source) p.lead_source = d.source
  return p
}

/** Payload Meta Pixel equivalente al evento. PURO. */
export function metaPayload(event: ConversionEvent, d: ConversionData): Record<string, unknown> {
  const p: Record<string, unknown> = {}
  if (d.value != null) p.value = d.value
  if (d.currency) p.currency = d.currency
  if (d.items != null) p.num_items = d.items
  if (event === 'Lead' && d.source) p.content_name = d.source
  return p
}

export function track(event: ConversionEvent, data: ConversionData = {}): void {
  if (typeof window === 'undefined') return
  const w = window as W
  try {
    w.gtag?.('event', GA4_NAMES[event], ga4Payload(event, data))
    w.fbq?.('track', event, metaPayload(event, data), data.transactionId ? { eventID: data.transactionId } : undefined)
    w.clarity?.('event', event)
  } catch {
    /* un píxel roto nunca debe romper la tienda */
  }
}

// ── Purchase en la confirmación ──────────────────────────────────────────────
// El monto no se expone por API pública: el checkout lo deja en la sesión del
// navegador y la confirmación lo dispara UNA vez cuando el pago queda aprobado.
const PURCHASE_KEY = 'mk_pending_purchase'

export function rememberPurchase(d: ConversionData & { transactionId: string }): void {
  try { sessionStorage.setItem(PURCHASE_KEY, JSON.stringify(d)) } catch { /* sin almacenamiento */ }
}

/** Dispara Purchase si el pedido coincide con el guardado (y lo consume). */
export function trackPurchaseOnce(orderNumber: string): boolean {
  try {
    const raw = sessionStorage.getItem(PURCHASE_KEY)
    if (!raw) return false
    const d = JSON.parse(raw) as ConversionData
    if (d.transactionId !== orderNumber) return false
    sessionStorage.removeItem(PURCHASE_KEY)
    track('Purchase', d)
    return true
  } catch { return false }
}
