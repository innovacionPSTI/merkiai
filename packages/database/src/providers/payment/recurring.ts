/**
 * E20 · HU-310 · Cobro recurrente sobre las pasarelas de la tienda (swappable).
 *
 * Dos capacidades, ambas por REDIRECCIÓN (la tarjeta se escribe en la pasarela;
 * Merkiai nunca ve PAN/CVV → se mantiene SAQ A, ver docs/PCI-SAQ-A.md):
 *  - 'subscription': la pasarela guarda el medio de pago y cobra sola cada periodo
 *    (Mercado Pago · Suscripciones/preapproval). Merkiai sincroniza por webhook.
 *  - 'link': Merkiai programa cada cuota y envía un enlace de pago que redirige a la
 *    pasarela (Wompi, Bold, PayZen, Mercado Pago…). Funciona con cualquiera.
 *  - 'none': sin cobro en línea de cuotas (Tu Compra: flujo de integrador por pedido).
 */

export type RecurringCapability = 'subscription' | 'link' | 'none'

const CAPABILITIES: Record<string, RecurringCapability[]> = {
  mercadopago: ['subscription', 'link'],
  wompi: ['link'],
  bold: ['link'],
  payzen: ['link'],
  tucompra: [],
}

/** Capacidades de cobro recurrente de una pasarela. PURO. */
export function recurringCapabilities(provider: string | null | undefined): RecurringCapability[] {
  return provider ? CAPABILITIES[provider] ?? [] : []
}

/**
 * Modo efectivo para un plan con la pasarela activa: si el plan pide
 * 'subscription' y la pasarela no la soporta, cae a 'link'; si tampoco hay
 * enlace, 'none'. PURO.
 */
export function effectiveCollection(requested: 'link' | 'subscription', provider: string | null | undefined): RecurringCapability {
  const caps = recurringCapabilities(provider)
  if (requested === 'subscription' && caps.includes('subscription')) return 'subscription'
  return caps.includes('link') ? 'link' : 'none'
}

export interface CreateSubscriptionInput {
  reason: string
  externalReference: string
  payerEmail: string
  amount: number
  currency: string
  intervalUnit: 'week' | 'month' | 'year'
  intervalCount: number
  installments: number | null
  trialDays: number
  backUrl: string
}

export type SubscriptionStatus = 'pending' | 'authorized' | 'paused' | 'cancelled'

export interface RecurringProvider {
  readonly name: string
  createSubscription(input: CreateSubscriptionInput): Promise<{ providerRef: string; redirectUrl: string }>
  getSubscription(providerRef: string): Promise<{ status: SubscriptionStatus; externalReference: string | null }>
  cancelSubscription(providerRef: string): Promise<void>
}

type Fetch = typeof fetch

/** Frecuencia en el formato de Mercado Pago (solo admite days/months). PURO. */
export function mpFrequency(unit: 'week' | 'month' | 'year', count: number): { frequency: number; frequency_type: 'days' | 'months' } {
  if (unit === 'week') return { frequency: 7 * count, frequency_type: 'days' }
  return { frequency: unit === 'year' ? 12 * count : count, frequency_type: 'months' }
}

/** Mercado Pago · Suscripciones sin plan asociado (preapproval con pago pendiente → checkout de MP). */
export class MercadoPagoSubscriptions implements RecurringProvider {
  readonly name = 'mercadopago'
  private readonly base = 'https://api.mercadopago.com'
  constructor(private readonly accessToken: string, private readonly doFetch: Fetch = fetch) {}

  private async call(path: string, init: RequestInit = {}) {
    const res = await this.doFetch(`${this.base}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${this.accessToken}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(10_000),
    })
    const body = await res.json().catch(() => ({})) as Record<string, unknown>
    if (!res.ok) throw new Error(`mercadopago preapproval ${res.status}: ${String(body.message ?? '')}`.trim())
    return body
  }

  async createSubscription(i: CreateSubscriptionInput) {
    const auto: Record<string, unknown> = {
      ...mpFrequency(i.intervalUnit, i.intervalCount),
      transaction_amount: i.amount,
      currency_id: i.currency,
    }
    if (i.installments) auto.repetitions = i.installments
    if (i.trialDays > 0) auto.free_trial = { frequency: i.trialDays, frequency_type: 'days' }
    const body = await this.call('/preapproval', {
      method: 'POST',
      body: JSON.stringify({
        reason: i.reason.slice(0, 120), external_reference: i.externalReference, payer_email: i.payerEmail,
        back_url: i.backUrl, auto_recurring: auto, status: 'pending',
      }),
    })
    const id = String(body.id ?? '')
    const url = String(body.init_point ?? '')
    if (!id || !url.startsWith('https://')) throw new Error('mercadopago preapproval: respuesta sin id/init_point')
    return { providerRef: id, redirectUrl: url }
  }

  async getSubscription(ref: string) {
    const b = await this.call(`/preapproval/${encodeURIComponent(ref)}`)
    const s = String(b.status ?? 'pending')
    const status: SubscriptionStatus = s === 'authorized' || s === 'paused' || s === 'cancelled' ? s : 'pending'
    return { status, externalReference: typeof b.external_reference === 'string' ? b.external_reference : null }
  }

  async cancelSubscription(ref: string) {
    await this.call(`/preapproval/${encodeURIComponent(ref)}`, { method: 'PUT', body: JSON.stringify({ status: 'cancelled' }) })
  }
}

/** Proveedor de suscripciones para la pasarela activa (null si no soporta). */
export function recurringProviderFor(provider: string, credentials: Record<string, string | undefined>, doFetch?: Fetch): RecurringProvider | null {
  if (provider === 'mercadopago' && credentials.access_token) return new MercadoPagoSubscriptions(credentials.access_token, doFetch)
  return null
}
