/**
 * E6 · HU-108 · PayPalGateway — pasarela internacional (PayPal Orders v2).
 * Documentación: https://developer.paypal.com/docs/api/orders/v2/
 *                https://developer.paypal.com/api/rest/webhooks/rest/#verify-webhook-signature
 *
 * Flujo (intent CAPTURE):
 *   1. OAuth client-credentials → token (cache en memoria hasta su vencimiento).
 *   2. POST /v2/checkout/orders con `custom_id = invoice_id = order_number` →
 *      enlace `payer-action` (paypal.com/checkoutnow).
 *   3. El comprador aprueba y vuelve a `return_url` (ruta de la tienda), que
 *      CAPTURA el pago en el servidor (`PayPal-Request-Id` idempotente).
 *   4. El webhook (firmado y verificado con la API de PayPal) confirma o rechaza la
 *      captura y sirve de respaldo si el comprador no volvió a la tienda.
 *
 * Seguridad:
 *   - El monto y la referencia se leen SIEMPRE de la respuesta autenticada de
 *     PayPal (captura o consulta), nunca de la URL de retorno.
 *   - El webhook se verifica con POST /v1/notifications/verify-webhook-signature
 *     usando el `webhook_id` registrado (fail-closed: sin él, se rechaza).
 *   - Sin SDK (solo `fetch`) para no agregar dependencias.
 */
import type { PaymentGateway, CreatePaymentParams, PaymentStatus, WebhookPaymentData, RefundInput, RefundResult } from './types'

export interface PayPalConfig {
  clientId: string
  clientSecret: string
  /** `sandbox` (pruebas) o `live` (producción). */
  environment: 'sandbox' | 'live'
  /** Id del webhook registrado en la app de PayPal (para verificar firmas). */
  webhookId?: string
}

const BASES = { sandbox: 'https://api-m.sandbox.paypal.com', live: 'https://api-m.paypal.com' } as const
/** Monedas sin decimales en PayPal. */
const ZERO_DECIMAL = new Set(['HUF', 'JPY', 'TWD'])
/** Referencias de pedido permitidas (evita inyección en rutas de la API). */
const REF = /^[A-Za-z0-9_-]{1,64}$/
/** Id de orden / captura de PayPal. */
const PAYPAL_ID = /^[A-Z0-9]{8,36}$/

/** Monto con el formato de PayPal («19.99» o «5000» si la moneda no tiene decimales). PURA. */
export function paypalAmount(amountInCents: number, currency: string): string {
  return ZERO_DECIMAL.has(currency.toUpperCase()) ? String(Math.round(amountInCents / 100)) : (Math.round(amountInCents) / 100).toFixed(2)
}

export const isPayPalId = (v: unknown): v is string => typeof v === 'string' && PAYPAL_ID.test(v)

/** Cabeceras de firma que PayPal envía en cada webhook. */
export const PAYPAL_SIGNATURE_HEADERS = ['paypal-auth-algo', 'paypal-cert-url', 'paypal-transmission-id', 'paypal-transmission-sig', 'paypal-transmission-time'] as const

/** Solo certificados servidos por PayPal (defensa adicional; la verificación la hace PayPal). PURA. */
export function isPayPalCertUrl(url: string | null | undefined): boolean {
  try {
    const u = new URL(String(url))
    return u.protocol === 'https:' && (u.hostname === 'api.paypal.com' || u.hostname === 'api.sandbox.paypal.com' || u.hostname.endsWith('.paypal.com'))
  } catch { return false }
}

export interface PayPalCaptureResult {
  /** Nuestro order_number (custom_id de la unidad de compra). */
  orderReference: string | null
  status: PaymentStatus
  rawStatus: string
  captureId: string | null
  amount: number | null
  currency: string | null
}

interface PayPalOrderBody {
  id?: string
  status?: string
  purchase_units?: Array<{
    custom_id?: string; invoice_id?: string; reference_id?: string
    payments?: { captures?: Array<{ id?: string; status?: string; amount?: { value?: string; currency_code?: string }; custom_id?: string; invoice_id?: string }> }
  }>
  links?: Array<{ rel?: string; href?: string }>
  details?: Array<{ issue?: string }>
  message?: string
}

const tokenCache = new Map<string, { token: string; exp: number }>()

export class PayPalGateway implements PaymentGateway {
  readonly name = 'paypal'

  constructor(private readonly cfg: PayPalConfig) {}

  private get base(): string { return BASES[this.cfg.environment] ?? BASES.sandbox }

  /** Token OAuth (client credentials), con caché por cliente hasta 60 s antes de vencer. */
  async accessToken(now = Date.now()): Promise<string> {
    const key = `${this.cfg.environment}:${this.cfg.clientId}`
    const hit = tokenCache.get(key)
    if (hit && hit.exp > now) return hit.token
    const res = await fetch(`${this.base}/v1/oauth2/token`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${this.cfg.clientId}:${this.cfg.clientSecret}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
    })
    const data = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error_description?: string }
    if (!res.ok || !data.access_token) throw new Error(`PayPal OAuth falló ${res.status}: ${data.error_description ?? 'sin token'}`)
    tokenCache.set(key, { token: data.access_token, exp: now + Math.max(60, (data.expires_in ?? 300) - 60) * 1000 })
    return data.access_token
  }

  private async api(path: string, init: { method: string; body?: unknown; requestId?: string }): Promise<{ status: number; data: PayPalOrderBody & Record<string, unknown> }> {
    const token = await this.accessToken()
    const res = await fetch(`${this.base}${path}`, {
      method: init.method,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(init.requestId ? { 'PayPal-Request-Id': init.requestId } : {}),
        Prefer: 'return=representation',
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    })
    const data = (await res.json().catch(() => ({}))) as PayPalOrderBody & Record<string, unknown>
    return { status: res.status, data }
  }

  /** Crea la orden de PayPal y devuelve el enlace para que el comprador apruebe el pago. */
  async createPaymentUrl(params: CreatePaymentParams): Promise<string> {
    if (!REF.test(params.orderNumber)) throw new Error('PayPal: referencia de pedido inválida.')
    const currency = (params.currency || 'USD').toUpperCase()
    const origin = new URL(params.webhookUrl).origin
    const sep = params.redirectUrl.includes('?') ? '&' : '?'
    const { status, data } = await this.api('/v2/checkout/orders', {
      method: 'POST',
      requestId: `create-${params.orderNumber}`,
      body: {
        intent: 'CAPTURE',
        purchase_units: [{
          reference_id: params.orderNumber,
          custom_id: params.orderNumber,
          invoice_id: params.orderNumber,
          description: `Pedido ${params.orderNumber}`.slice(0, 127),
          amount: { currency_code: currency, value: paypalAmount(params.amountInCents, currency) },
        }],
        payment_source: {
          paypal: {
            experience_context: {
              user_action: 'PAY_NOW',
              shipping_preference: 'NO_SHIPPING',
              locale: params.locale && /^[a-z]{2}-[A-Z]{2}$/.test(params.locale) ? params.locale : undefined,
              // La tienda captura en el servidor al volver; el pedido se identifica por el token de PayPal.
              return_url: `${origin}/api/payments/paypal/return?order=${encodeURIComponent(params.orderNumber)}`,
              cancel_url: `${params.redirectUrl}${sep}status=cancelled`,
            },
          },
        },
      },
    })
    const link = data.links?.find((l) => l.rel === 'payer-action' || l.rel === 'approve')?.href
    if (status >= 300 || !link) throw new Error(`PayPal crear orden falló ${status}: ${data.message ?? data.details?.[0]?.issue ?? 'sin enlace'}`)
    return link
  }

  /** Lee el resultado de una orden (o de su captura) de forma autenticada. PURA sobre la respuesta. */
  static readResult(data: PayPalOrderBody): PayPalCaptureResult {
    const unit = data.purchase_units?.[0]
    const cap = unit?.payments?.captures?.[0]
    const raw = cap?.status ?? data.status ?? 'UNKNOWN'
    const value = cap?.amount?.value != null ? Number(cap.amount.value) : null
    return {
      orderReference: unit?.custom_id ?? unit?.invoice_id ?? cap?.custom_id ?? cap?.invoice_id ?? null,
      status: PayPalGateway.mapRaw(raw),
      rawStatus: raw,
      captureId: cap?.id ?? null,
      amount: value != null && Number.isFinite(value) ? value : null,
      currency: cap?.amount?.currency_code ?? null,
    }
  }

  static mapRaw(raw: string): PaymentStatus {
    if (raw === 'COMPLETED') return 'approved'
    if (raw === 'DECLINED' || raw === 'DENIED' || raw === 'FAILED' || raw === 'VOIDED' || raw === 'REFUNDED' || raw === 'REVERSED') return 'rejected'
    return 'pending'
  }

  /**
   * Captura una orden aprobada. Idempotente (`PayPal-Request-Id`): repetirla no
   * cobra dos veces. Si ya estaba capturada, consulta la orden y devuelve su estado.
   */
  async captureOrder(paypalOrderId: string): Promise<PayPalCaptureResult> {
    if (!isPayPalId(paypalOrderId)) throw new Error('PayPal: id de orden inválido.')
    const cap = await this.api(`/v2/checkout/orders/${paypalOrderId}/capture`, { method: 'POST', requestId: `capture-${paypalOrderId}`, body: {} })
    if (cap.status < 300) return PayPalGateway.readResult(cap.data)
    const issue = cap.data.details?.[0]?.issue
    if (cap.status === 422 && (issue === 'ORDER_ALREADY_CAPTURED' || issue === 'DUPLICATE_INVOICE_ID' || issue === 'ORDER_NOT_APPROVED')) {
      return this.getOrder(paypalOrderId)
    }
    throw new Error(`PayPal captura falló ${cap.status}: ${issue ?? cap.data.message ?? 'error'}`)
  }

  async getOrder(paypalOrderId: string): Promise<PayPalCaptureResult> {
    if (!isPayPalId(paypalOrderId)) throw new Error('PayPal: id de orden inválido.')
    const r = await this.api(`/v2/checkout/orders/${paypalOrderId}`, { method: 'GET' })
    if (r.status >= 300) throw new Error(`PayPal consulta falló ${r.status}`)
    return PayPalGateway.readResult(r.data)
  }

  /** La firma de PayPal se verifica con su API: usa `verifyWebhookAsync`. Síncrono = rechazo (fail-closed). */
  verifyWebhook(): boolean {
    return false
  }

  /**
   * Verifica el webhook con POST /v1/notifications/verify-webhook-signature.
   * Fail-closed: sin `webhook_id`, sin cabeceras o con certificado ajeno → false.
   */
  async verifyWebhookAsync(rawBody: string, headers: Record<string, string | null>): Promise<boolean> {
    if (!this.cfg.webhookId) return false
    if (PAYPAL_SIGNATURE_HEADERS.some((h) => !headers[h])) return false
    if (!isPayPalCertUrl(headers['paypal-cert-url'])) return false
    let event: unknown
    try { event = JSON.parse(rawBody) } catch { return false }
    try {
      const token = await this.accessToken()
      const res = await fetch(`${this.base}/v1/notifications/verify-webhook-signature`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          auth_algo: headers['paypal-auth-algo'],
          cert_url: headers['paypal-cert-url'],
          transmission_id: headers['paypal-transmission-id'],
          transmission_sig: headers['paypal-transmission-sig'],
          transmission_time: headers['paypal-transmission-time'],
          webhook_id: this.cfg.webhookId,
          webhook_event: event,
        }),
      })
      const data = (await res.json().catch(() => ({}))) as { verification_status?: string }
      return res.ok && data.verification_status === 'SUCCESS'
    } catch { return false }
  }

  mapStatus(rawStatus: string): PaymentStatus {
    return PayPalGateway.mapRaw(rawStatus)
  }

  /**
   * Eventos manejados:
   *   PAYMENT.CAPTURE.COMPLETED / DENIED / DECLINED / REVERSED → resultado de la captura
   *   CHECKOUT.ORDER.APPROVED → el comprador aprobó pero no volvió: `rawStatus = APPROVED`
   *     y `paymentId` = id de la ORDEN (la ruta la captura en el servidor).
   * Otros → null.
   */
  extractWebhookData(body: unknown): WebhookPaymentData | null {
    let ev: { event_type?: string; resource?: { id?: string; status?: string; custom_id?: string; invoice_id?: string; amount?: { value?: string }; purchase_units?: Array<{ custom_id?: string; invoice_id?: string }> } }
    try { ev = (typeof body === 'string' ? JSON.parse(body) : body) as typeof ev } catch { return null }
    const r = ev?.resource
    if (!r?.id) return null
    if (ev.event_type === 'CHECKOUT.ORDER.APPROVED') {
      const ref = r.purchase_units?.[0]?.custom_id ?? r.purchase_units?.[0]?.invoice_id
      return ref ? { orderReference: ref, rawStatus: 'APPROVED', paymentId: r.id } : null
    }
    if (!ev.event_type?.startsWith('PAYMENT.CAPTURE.')) return null
    const ref = r.custom_id ?? r.invoice_id
    if (!ref) return null
    const value = r.amount?.value != null ? Number(r.amount.value) : undefined
    return { orderReference: ref, rawStatus: r.status ?? ev.event_type.replace('PAYMENT.CAPTURE.', ''), paymentId: r.id, amountCop: Number.isFinite(value) ? value : undefined }
  }

  /** HU-107b · Reembolso total o parcial de una captura (idempotente por `PayPal-Request-Id`). */
  async refund(input: RefundInput): Promise<RefundResult> {
    if (!isPayPalId(input.paymentId)) return { status: 'failed', message: 'Identificador de captura inválido' }
    try {
      const { status, data } = await this.api(`/v2/payments/captures/${input.paymentId}/refund`, {
        method: 'POST',
        requestId: input.idempotencyKey,
        body: { amount: { currency_code: input.currency.toUpperCase(), value: paypalAmount(Math.round(input.amount * 100), input.currency) } },
      })
      if (status >= 300) return { status: 'failed', message: String(data.message ?? data.details?.[0]?.issue ?? `PayPal ${status}`).slice(0, 300) }
      const st = String(data.status ?? '')
      if (st === 'COMPLETED') return { status: 'succeeded', providerRef: String(data.id ?? '') }
      if (st === 'FAILED' || st === 'CANCELLED') return { status: 'failed', message: `Reembolso ${st}` }
      return { status: 'pending', providerRef: String(data.id ?? '') }
    } catch {
      return { status: 'pending', providerRef: '' }
    }
  }
}
