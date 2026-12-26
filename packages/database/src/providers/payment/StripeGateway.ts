/**
 * E6 · HU-108 · StripeGateway — pasarela internacional (Stripe Checkout).
 * Documentación: https://docs.stripe.com/api/checkout/sessions/create
 *                https://docs.stripe.com/webhooks#verify-manually
 *
 * Flujo:
 *   1. POST /v1/checkout/sessions (form-encoded, `Authorization: Bearer sk_…`) con
 *      `client_reference_id = order_number` → devuelve `url` (checkout.stripe.com).
 *   2. Se redirige al cliente a esa URL.
 *   3. Stripe notifica por webhook firmado (`Stripe-Signature: t=…,v1=…`,
 *      HMAC-SHA256 de `${t}.${body}` con el secreto `whsec_…`).
 *
 * Sin SDK (solo `fetch`) para no agregar dependencias. Montos: Stripe usa la
 * unidad mínima de cada moneda; las monedas sin decimales (CLP, JPY, …) van en
 * unidades enteras.
 */
import { createHmac, timingSafeEqual } from 'crypto'
import type { PaymentGateway, CreatePaymentParams, PaymentStatus, WebhookPaymentData, RefundInput, RefundResult } from './types'

export interface StripeConfig {
  /** Llave secreta `sk_test_…` / `sk_live_…` (o restringida `rk_…`). */
  secretKey: string
  /** Secreto de firma del endpoint de webhook (`whsec_…`). */
  webhookSecret?: string
}

const API = 'https://api.stripe.com'
/** Tolerancia de la firma (segundos) contra repeticiones. */
export const STRIPE_SIGNATURE_TOLERANCE = 300

/** Monedas sin decimales en Stripe (se envían en unidades, no centavos). */
const ZERO_DECIMAL = new Set(['BIF', 'CLP', 'DJF', 'GNF', 'JPY', 'KMF', 'KRW', 'MGA', 'PYG', 'RWF', 'UGX', 'VND', 'VUV', 'XAF', 'XOF', 'XPF'])

/** Monto en la unidad mínima de Stripe a partir de centavos (×100 de la unidad mayor). PURA. */
export function stripeMinorUnits(amountInCents: number, currency: string): number {
  return ZERO_DECIMAL.has(currency.toUpperCase()) ? Math.round(amountInCents / 100) : Math.round(amountInCents)
}

/** Unidad mayor (pesos, dólares) a partir de la unidad mínima de Stripe. PURA. */
export function stripeMajorUnits(minor: number, currency: string): number {
  return ZERO_DECIMAL.has(currency.toUpperCase()) ? minor : minor / 100
}

/** Idiomas que acepta Stripe Checkout (subconjunto); el resto → `auto`. */
function stripeLocale(locale?: string | null): string {
  const l = (locale ?? '').toLowerCase()
  if (l.startsWith('es')) return 'es'
  if (l.startsWith('en')) return 'en'
  if (l.startsWith('pt')) return 'pt'
  if (l.startsWith('fr')) return 'fr'
  return 'auto'
}

/** Cuerpo form-encoded de Stripe (claves con corchetes). PURA. */
export function formEncode(fields: Record<string, string | number | undefined | null>): string {
  return Object.entries(fields)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&')
}

/**
 * Verifica `Stripe-Signature` (esquema v1). PURA con `now` inyectable.
 * Acepta varias firmas `v1` (rotación de secretos) y rechaza fuera de la tolerancia.
 */
export function verifyStripeSignature(rawBody: string, header: string | null, secret: string, now = Date.now()): boolean {
  if (!header || !secret) return false
  const parts = header.split(',').map((p) => p.trim().split('='))
  const t = parts.find(([k]) => k === 't')?.[1]
  const sigs = parts.filter(([k]) => k === 'v1').map(([, v]) => v).filter(Boolean)
  if (!t || !/^\d+$/.test(t) || sigs.length === 0) return false
  if (Math.abs(Math.floor(now / 1000) - Number(t)) > STRIPE_SIGNATURE_TOLERANCE) return false
  const expected = createHmac('sha256', secret).update(`${t}.${rawBody}`, 'utf8').digest('hex')
  const exp = Buffer.from(expected, 'hex')
  return sigs.some((s) => {
    const got = Buffer.from(s, 'hex')
    return got.length === exp.length && timingSafeEqual(got, exp)
  })
}

interface StripeEvent {
  id?: string
  type?: string
  data?: { object?: { object?: string; client_reference_id?: string | null; payment_status?: string; payment_intent?: string | null; amount_total?: number | null; currency?: string | null; metadata?: Record<string, string> } }
}

export class StripeGateway implements PaymentGateway {
  readonly name = 'stripe'

  constructor(private readonly cfg: StripeConfig) {}

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return { Authorization: `Bearer ${this.cfg.secretKey}`, 'Content-Type': 'application/x-www-form-urlencoded', ...extra }
  }

  /** Crea una sesión de Stripe Checkout (un ítem con el total del pedido) y devuelve su URL. */
  async createPaymentUrl(params: CreatePaymentParams): Promise<string> {
    const currency = (params.currency || 'USD').toLowerCase()
    const sep = params.redirectUrl.includes('?') ? '&' : '?'
    const body = formEncode({
      mode: 'payment',
      client_reference_id: params.orderNumber,
      success_url: `${params.redirectUrl}${sep}status=success`,
      cancel_url: `${params.redirectUrl}${sep}status=cancelled`,
      customer_email: params.customerEmail,
      locale: stripeLocale(params.locale),
      'line_items[0][quantity]': 1,
      'line_items[0][price_data][currency]': currency,
      'line_items[0][price_data][unit_amount]': stripeMinorUnits(params.amountInCents, currency),
      'line_items[0][price_data][product_data][name]': `Pedido ${params.orderNumber}`,
      'metadata[order_number]': params.orderNumber,
      'payment_intent_data[metadata][order_number]': params.orderNumber,
    })
    const res = await fetch(`${API}/v1/checkout/sessions`, {
      method: 'POST',
      // Mismo pedido → misma sesión si se reintenta la petición.
      headers: this.headers({ 'Idempotency-Key': `checkout-${params.orderNumber}` }),
      body,
    })
    const data = (await res.json().catch(() => ({}))) as { url?: string; error?: { message?: string } }
    if (!res.ok || !data.url) throw new Error(`Stripe checkout falló ${res.status}: ${data.error?.message ?? 'sin URL'}`)
    return data.url
  }

  verifyWebhook(rawBody: string, headers: Record<string, string | null>): boolean {
    return verifyStripeSignature(rawBody, headers['stripe-signature'] ?? null, this.cfg.webhookSecret ?? '')
  }

  mapStatus(rawStatus: string): PaymentStatus {
    if (rawStatus === 'paid' || rawStatus === 'no_payment_required') return 'approved'
    if (rawStatus === 'failed' || rawStatus === 'expired') return 'rejected'
    return 'pending'
  }

  /**
   * Eventos de la sesión de Checkout:
   *   checkout.session.completed            → `payment_status` (paid | unpaid si el medio es asíncrono)
   *   checkout.session.async_payment_succeeded → paid
   *   checkout.session.async_payment_failed    → failed
   *   checkout.session.expired                 → expired
   * Cualquier otro evento se ignora (null).
   */
  extractWebhookData(body: unknown): WebhookPaymentData | null {
    let ev: StripeEvent
    try { ev = (typeof body === 'string' ? JSON.parse(body) : body) as StripeEvent } catch { return null }
    const obj = ev?.data?.object
    if (!obj || obj.object !== 'checkout.session') return null
    const ref = obj.client_reference_id || obj.metadata?.order_number
    if (!ref) return null
    let raw: string
    switch (ev.type) {
      case 'checkout.session.completed': raw = obj.payment_status ?? 'unpaid'; break
      case 'checkout.session.async_payment_succeeded': raw = 'paid'; break
      case 'checkout.session.async_payment_failed': raw = 'failed'; break
      case 'checkout.session.expired': raw = 'expired'; break
      default: return null
    }
    const currency = obj.currency ?? 'usd'
    return {
      orderReference: ref,
      rawStatus: raw,
      paymentId: obj.payment_intent ?? undefined,
      amountCop: obj.amount_total != null ? stripeMajorUnits(obj.amount_total, currency) : undefined,
    }
  }

  /** HU-107b · Reembolso total o parcial (POST /v1/refunds) con clave de idempotencia. */
  async refund(input: RefundInput): Promise<RefundResult> {
    if (!/^pi_[A-Za-z0-9]+$/.test(input.paymentId)) return { status: 'failed', message: 'Identificador de pago inválido' }
    try {
      const res = await fetch(`${API}/v1/refunds`, {
        method: 'POST',
        headers: this.headers({ 'Idempotency-Key': input.idempotencyKey }),
        body: formEncode({ payment_intent: input.paymentId, amount: stripeMinorUnits(Math.round(input.amount * 100), input.currency) }),
      })
      const data = (await res.json().catch(() => ({}))) as { id?: string; status?: string; error?: { message?: string } }
      if (!res.ok) return { status: 'failed', message: (data.error?.message ?? `Stripe ${res.status}`).slice(0, 300) }
      if (data.status === 'succeeded') return { status: 'succeeded', providerRef: data.id ?? '' }
      if (data.status === 'failed' || data.status === 'canceled') return { status: 'failed', message: `Reembolso ${data.status}` }
      return { status: 'pending', providerRef: data.id ?? '' }
    } catch {
      return { status: 'pending', providerRef: '' }
    }
  }
}
