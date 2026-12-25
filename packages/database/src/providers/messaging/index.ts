/**
 * E8 · HU-153 · Mensajería transaccional intercambiable (WhatsApp / SMS).
 *
 *   'whatsapp_cloud' → WhatsApp Cloud API de Meta (plantillas aprobadas: los
 *                      mensajes iniciados por la empresa requieren plantilla).
 *   'twilio_sms'     → SMS por Twilio (texto libre).
 *
 * Sin SDK: llamadas HTTP con `fetch` (inyectable en pruebas).
 */
export type OrderMessageKind = 'paid' | 'shipped' | 'delivered'

export interface OrderMessage {
  kind: OrderMessageKind
  /** Variables en orden: {1}=nombre, {2}=pedido, {3}=tienda, {4}=extra (guía o total). */
  params: string[]
  /** Texto completo (para SMS y para registro). */
  text: string
}

export interface MessagingProvider {
  readonly name: string
  readonly channel: 'whatsapp' | 'sms'
  /** `to` en formato E.164 (+573001234567). */
  send(to: string, message: OrderMessage): Promise<void>
}

type Fetch = typeof fetch

export class WhatsAppCloudProvider implements MessagingProvider {
  readonly name = 'whatsapp_cloud'
  readonly channel = 'whatsapp' as const
  constructor(private readonly c: { accessToken: string; phoneNumberId: string; language: string; templates: Partial<Record<OrderMessageKind, string>> }, private readonly doFetch: Fetch = fetch) {}

  async send(to: string, m: OrderMessage): Promise<void> {
    const template = this.c.templates[m.kind]
    if (!template) return // la tienda no configuró plantilla para este aviso
    const res = await this.doFetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(this.c.phoneNumberId)}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.c.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp', to: to.replace(/^\+/, ''), type: 'template',
        template: { name: template, language: { code: this.c.language }, components: [{ type: 'body', parameters: m.params.map((text) => ({ type: 'text', text })) }] },
      }),
      signal: AbortSignal.timeout(8000),
    })
    if (!res.ok) throw new Error(`whatsapp ${res.status}`)
  }
}

export class TwilioSmsProvider implements MessagingProvider {
  readonly name = 'twilio_sms'
  readonly channel = 'sms' as const
  constructor(private readonly c: { accountSid: string; authToken: string; from: string }, private readonly doFetch: Fetch = fetch) {}

  async send(to: string, m: OrderMessage): Promise<void> {
    const res = await this.doFetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(this.c.accountSid)}/Messages.json`, {
      method: 'POST',
      headers: { authorization: `Basic ${Buffer.from(`${this.c.accountSid}:${this.c.authToken}`).toString('base64')}`, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ To: to, From: this.c.from, Body: m.text.slice(0, 600) }).toString(),
      signal: AbortSignal.timeout(8000),
    })
    if (!res.ok) throw new Error(`twilio ${res.status}`)
  }
}

/** Proveedor a partir de la instancia activa de la tienda (null si faltan datos). */
export function messagingProviderFrom(provider: string, creds: Record<string, string | undefined>, doFetch?: Fetch): MessagingProvider | null {
  if (provider === 'whatsapp_cloud' && creds.access_token && creds.phone_number_id) {
    return new WhatsAppCloudProvider({
      accessToken: creds.access_token, phoneNumberId: creds.phone_number_id.trim(), language: (creds.template_language || 'es').trim(),
      templates: { paid: creds.template_paid?.trim() || undefined, shipped: creds.template_shipped?.trim() || undefined, delivered: creds.template_delivered?.trim() || undefined },
    }, doFetch)
  }
  if (provider === 'twilio_sms' && creds.account_sid && creds.auth_token && creds.from_number) {
    return new TwilioSmsProvider({ accountSid: creds.account_sid.trim(), authToken: creds.auth_token, from: creds.from_number.trim() }, doFetch)
  }
  return null
}

/**
 * Teléfono en E.164 a partir de lo que escribió el comprador y el código del país
 * del pedido. null si no parece un móvil válido. PURA.
 */
export function toE164(phone: string | null | undefined, callingCode: string): string | null {
  const raw = String(phone ?? '').trim()
  if (!raw) return null
  const digits = raw.replace(/\D/g, '')
  const cc = callingCode.replace(/\D/g, '')
  let full: string
  if (raw.startsWith('+')) full = digits
  else if (raw.startsWith('00')) full = digits.slice(2)
  else if (cc && digits.startsWith(cc) && digits.length > cc.length + 7) full = digits
  else full = cc + digits.replace(/^0+/, '')
  return full.length >= 8 && full.length <= 15 ? `+${full}` : null
}

/** Mensaje del aviso de un pedido. PURA. */
export function orderMessage(kind: OrderMessageKind, o: { customerName: string | null; orderNumber: string; storeName: string; tracking?: string | null; total?: string | null }): OrderMessage {
  const name = (o.customerName ?? '').trim().split(/\s+/)[0] || 'Hola'
  const extra = kind === 'paid' ? (o.total ?? '') : (o.tracking ?? '')
  const text = kind === 'paid'
    ? `${name}, recibimos el pago de tu pedido ${o.orderNumber} en ${o.storeName}${o.total ? ` (${o.total})` : ''}. Te avisaremos cuando lo enviemos.`
    : kind === 'shipped'
      ? `${name}, tu pedido ${o.orderNumber} de ${o.storeName} va en camino.${o.tracking ? ` Guía: ${o.tracking}.` : ''}`
      : `${name}, tu pedido ${o.orderNumber} de ${o.storeName} fue entregado. ¡Gracias por tu compra!`
  return { kind, params: [name, o.orderNumber, o.storeName, extra || '-'], text }
}

/** Evento de dominio → tipo de aviso (o null si no se avisa). PURA. */
export function orderMessageKindFor(eventType: string, payload: { status?: string; channel?: string }): OrderMessageKind | null {
  if (payload.channel === 'pos') return null // la caja entrega su recibo en persona
  if (eventType === 'order.paid') return 'paid'
  if (eventType === 'order.status_changed' && (payload.status === 'shipped' || payload.status === 'delivered')) return payload.status
  return null
}
