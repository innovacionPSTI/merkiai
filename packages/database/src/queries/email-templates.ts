import type { Db } from '../client'
import { baseLanguage } from '@merkiai/i18n'

/**
 * Plantillas de email editables (HU-160). Override por tienda del asunto y el
 * cuerpo de cada correo transaccional, con variables `{{...}}`. Si no hay
 * override, se usa el default de sistema de este catálogo (fallback). La
 * interpolación es pura y testeable; el layout HTML lo renderiza la app.
 */

export type EmailTemplateType =
  | 'payment.confirmed' | 'payment.rejected'
  | 'order.processing' | 'order.shipped' | 'order.delivered' | 'order.cancelled' | 'order.exception'
  | 'account.welcome' | 'account.recovery'
  | 'cart.abandoned'
  | 'order.ready_for_pickup' | 'order.picked_up'
  | 'pos.receipt'

export interface EmailTemplateDef {
  type: EmailTemplateType
  label: string
  /** Variables disponibles para este tipo (para ayuda en el admin). */
  vars: string[]
  subject: string
  body: string
}

/** Catálogo de tipos con defaults de sistema (es). Fuente del fallback. */
export const EMAIL_TEMPLATES: EmailTemplateDef[] = [
  { type: 'payment.confirmed', label: 'Pago confirmado', vars: ['customer_name', 'order_number', 'total'],
    subject: 'Confirmamos tu pago — pedido {{order_number}}',
    body: 'Hola {{customer_name}},\n\nRecibimos tu pago del pedido {{order_number}}. ¡Gracias por tu compra! Te avisaremos cuando lo despachemos.' },
  { type: 'payment.rejected', label: 'Pago rechazado', vars: ['customer_name', 'order_number'],
    subject: 'Tu pago no se pudo procesar — pedido {{order_number}}',
    body: 'Hola {{customer_name}},\n\nNo pudimos procesar el pago del pedido {{order_number}}. Puedes intentar de nuevo o usar otro medio de pago.' },
  { type: 'order.processing', label: 'Pedido en proceso', vars: ['customer_name', 'order_number'],
    subject: 'Tu pedido {{order_number}} está en proceso',
    body: 'Hola {{customer_name}},\n\nEstamos preparando tu pedido {{order_number}}. Pronto tendrás novedades.' },
  { type: 'order.shipped', label: 'Pedido enviado', vars: ['customer_name', 'order_number', 'tracking_url', 'carrier_name'],
    subject: 'Tu pedido {{order_number}} va en camino',
    body: 'Hola {{customer_name}},\n\nTu pedido {{order_number}} fue enviado con {{carrier_name}}. Sigue tu envío aquí: {{tracking_url}}' },
  { type: 'order.delivered', label: 'Pedido entregado', vars: ['customer_name', 'order_number'],
    subject: 'Tu pedido {{order_number}} fue entregado',
    body: 'Hola {{customer_name}},\n\nTu pedido {{order_number}} fue entregado. ¡Esperamos que lo disfrutes!' },
  { type: 'order.cancelled', label: 'Pedido cancelado', vars: ['customer_name', 'order_number'],
    subject: 'Tu pedido {{order_number}} fue cancelado',
    body: 'Hola {{customer_name}},\n\nTu pedido {{order_number}} fue cancelado. Si tienes dudas, contáctanos.' },
  { type: 'order.exception', label: 'Incidencia en el pedido', vars: ['customer_name', 'order_number'],
    subject: 'Hay una novedad con tu pedido {{order_number}}',
    body: 'Hola {{customer_name}},\n\nTuvimos una incidencia con tu pedido {{order_number}}. Nuestro equipo te contactará.' },
  { type: 'account.welcome', label: 'Bienvenida', vars: ['customer_name'],
    subject: '¡Bienvenido/a!',
    body: 'Hola {{customer_name}},\n\nGracias por crear tu cuenta. ¡Te damos la bienvenida!' },
  { type: 'account.recovery', label: 'Recuperar contraseña', vars: ['customer_name', 'reset_url'],
    subject: 'Recupera tu contraseña',
    body: 'Hola {{customer_name}},\n\nPara restablecer tu contraseña entra aquí: {{reset_url}}\n\nSi no fuiste tú, ignora este correo.' },
  // HU-110 · retiro en tienda.
  { type: 'order.ready_for_pickup', label: 'Pedido listo para retiro', vars: ['customer_name', 'order_number', 'pickup_place'],
    subject: 'Tu pedido {{order_number}} está listo para recoger',
    body: 'Hola {{customer_name}},\n\nTu pedido {{order_number}} ya está listo. Puedes recogerlo en: {{pickup_place}}.\n\nLleva tu número de pedido y un documento de identidad.' },
  { type: 'order.picked_up', label: 'Pedido retirado', vars: ['customer_name', 'order_number'],
    subject: 'Recogiste tu pedido {{order_number}}',
    body: 'Hola {{customer_name}},\n\nConfirmamos que recogiste tu pedido {{order_number}}. ¡Gracias por tu compra!' },
  // HU-507 · recibo digital de la caja.
  { type: 'pos.receipt', label: 'Recibo de compra en tienda', vars: ['customer_name', 'ticket', 'receipt'],
    subject: 'Tu recibo de compra {{ticket}}',
    body: 'Hola {{customer_name}},\n\nGracias por tu compra. Este es tu recibo:\n\n{{receipt}}' },
  // HU-109 · carrito abandonado.
  { type: 'cart.abandoned', label: 'Carrito abandonado', vars: ['customer_name', 'items_summary', 'recovery_url', 'unsubscribe_url'],
    subject: '¿Olvidaste algo? Tu carrito te espera',
    body: 'Hola {{customer_name}},\n\nDejaste esto en tu carrito: {{items_summary}}.\n\nRetoma tu compra aquí: {{recovery_url}}\n\nSi no quieres recibir más recordatorios: {{unsubscribe_url}}' },
]

/**
 * E28 · HU-465 · defaults de sistema en otros idiomas (la referencia es `es`,
 * arriba). Cada idioma base tiene su propio texto; si falta un tipo, cae a `es`.
 */
const EMAIL_TEMPLATE_TEXT: Record<string, Partial<Record<EmailTemplateType, { label: string; subject: string; body: string }>>> = {
  en: {
    'payment.confirmed': { label: 'Payment confirmed', subject: 'We received your payment — order {{order_number}}',
      body: 'Hi {{customer_name}},\n\nWe received the payment for order {{order_number}}. Thank you for your purchase! We will let you know when it ships.' },
    'payment.rejected': { label: 'Payment declined', subject: 'Your payment could not be processed — order {{order_number}}',
      body: 'Hi {{customer_name}},\n\nWe could not process the payment for order {{order_number}}. You can try again or use another payment method.' },
    'order.processing': { label: 'Order processing', subject: 'Your order {{order_number}} is being processed',
      body: 'Hi {{customer_name}},\n\nWe are preparing your order {{order_number}}. You will hear from us soon.' },
    'order.shipped': { label: 'Order shipped', subject: 'Your order {{order_number}} is on its way',
      body: 'Hi {{customer_name}},\n\nYour order {{order_number}} was shipped with {{carrier_name}}. Track your shipment here: {{tracking_url}}' },
    'order.delivered': { label: 'Order delivered', subject: 'Your order {{order_number}} was delivered',
      body: 'Hi {{customer_name}},\n\nYour order {{order_number}} was delivered. We hope you enjoy it!' },
    'order.cancelled': { label: 'Order cancelled', subject: 'Your order {{order_number}} was cancelled',
      body: 'Hi {{customer_name}},\n\nYour order {{order_number}} was cancelled. If you have any questions, contact us.' },
    'order.exception': { label: 'Order issue', subject: 'There is an update about your order {{order_number}}',
      body: 'Hi {{customer_name}},\n\nThere was an issue with your order {{order_number}}. Our team will contact you.' },
    'account.welcome': { label: 'Welcome', subject: 'Welcome!',
      body: 'Hi {{customer_name}},\n\nThank you for creating your account. Welcome aboard!' },
    'account.recovery': { label: 'Password recovery', subject: 'Reset your password',
      body: 'Hi {{customer_name}},\n\nTo reset your password go here: {{reset_url}}\n\nIf this was not you, ignore this email.' },
    'order.ready_for_pickup': { label: 'Order ready for pickup', subject: 'Your order {{order_number}} is ready for pickup',
      body: 'Hi {{customer_name}},\n\nYour order {{order_number}} is ready. You can pick it up at: {{pickup_place}}.\n\nPlease bring your order number and an ID.' },
    'order.picked_up': { label: 'Order picked up', subject: 'You picked up your order {{order_number}}',
      body: 'Hi {{customer_name}},\n\nWe confirm you picked up your order {{order_number}}. Thank you for your purchase!' },
    'pos.receipt': { label: 'In-store purchase receipt', subject: 'Your receipt {{ticket}}',
      body: 'Hi {{customer_name}},\n\nThank you for your purchase. Here is your receipt:\n\n{{receipt}}' },
    'cart.abandoned': { label: 'Abandoned cart', subject: 'Forgot something? Your cart is waiting',
      body: 'Hi {{customer_name}},\n\nYou left this in your cart: {{items_summary}}.\n\nPick up where you left off: {{recovery_url}}\n\nTo stop these reminders: {{unsubscribe_url}}' },
  },
}

/** Idiomas con textos de sistema para las plantillas (la referencia primero). */
export const EMAIL_TEMPLATE_LANGUAGES = ['es', ...Object.keys(EMAIL_TEMPLATE_TEXT)] as const

/** Idioma de plantilla para un locale (`es-MX` → `es`, `en-US` → `en`; desconocido → `es`). */
export function emailTemplateLanguage(locale?: string | null): string {
  const lang = baseLanguage(locale || 'es')
  return (EMAIL_TEMPLATE_LANGUAGES as readonly string[]).includes(lang) ? lang : 'es'
}

/**
 * Definición de un tipo en un idioma: etiqueta, asunto y cuerpo de sistema del
 * idioma pedido (o `es` si no hay traducción). Las variables no cambian.
 */
export function emailTemplateDef(type: string, locale?: string | null): EmailTemplateDef | undefined {
  const def = EMAIL_TEMPLATES.find((t) => t.type === type)
  if (!def) return undefined
  const text = EMAIL_TEMPLATE_TEXT[emailTemplateLanguage(locale)]?.[def.type]
  return text ? { ...def, ...text } : def
}

/** Catálogo completo en un idioma (para el editor del admin). */
export function emailTemplatesFor(locale?: string | null): EmailTemplateDef[] {
  return EMAIL_TEMPLATES.map((t) => emailTemplateDef(t.type, locale)!)
}

/** Interpola `{{var}}` con los valores dados; variables faltantes → ''. Pura. */
export function renderTemplateString(tpl: string, vars: Record<string, string | number | null | undefined>): string {
  return (tpl ?? '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, k: string) => {
    const v = vars[k]
    return v === undefined || v === null ? '' : String(v)
  })
}

export interface ResolvedTemplate { subject: string; body: string; enabled: boolean }

/**
 * Resuelve asunto+cuerpo interpolados para un tipo: usa el override de la tienda
 * si existe, si no el default de sistema. `enabled=false` ⇒ el llamador NO envía.
 * El default sale del idioma del `locale` (E28 · HU-465). Pura (recibe el
 * override ya leído de BD, que debe ser del mismo idioma).
 */
export function resolveTemplate(
  type: string,
  vars: Record<string, string | number | null | undefined>,
  override?: { subject?: string; body?: string; enabled?: boolean } | null,
  locale?: string | null,
): ResolvedTemplate | null {
  const def = emailTemplateDef(type, locale)
  const subjectTpl = override?.subject ?? def?.subject
  const bodyTpl = override?.body ?? def?.body
  if (subjectTpl == null || bodyTpl == null) return null
  return {
    subject: renderTemplateString(subjectTpl, vars),
    body: renderTemplateString(bodyTpl, vars),
    enabled: override?.enabled ?? true,
  }
}

// ── Capa de datos ─────────────────────────────────────────────────────────────

export interface EmailTemplateRow { type: string; subject: string; body: string; enabled: boolean; locale: string }

/** Overrides guardados del tenant en un idioma (merge con el catálogo en el admin).
 *  Se guardan por idioma base (`es`, `en`): `es-MX` y `es-CO` comparten plantilla. */
export async function listEmailTemplates(db: Db, locale = 'es'): Promise<EmailTemplateRow[]> {
  const { data } = await db.from('email_templates').select('type, subject, body, enabled, locale').eq('locale', emailTemplateLanguage(locale))
  return (data ?? []) as EmailTemplateRow[]
}

/** Override de un tipo, o null si usa el default. */
export async function getEmailTemplateOverride(db: Db, type: string, locale = 'es'): Promise<EmailTemplateRow | null> {
  const { data } = await db.from('email_templates').select('type, subject, body, enabled, locale').eq('type', type).eq('locale', emailTemplateLanguage(locale)).maybeSingle()
  return (data as EmailTemplateRow) ?? null
}

export async function upsertEmailTemplate(
  input: { type: string; subject: string; body: string; enabled: boolean; locale?: string },
  db: Db,
  tenantId: string,
): Promise<void> {
  if (!emailTemplateDef(input.type)) throw new Error('Tipo de plantilla desconocido.')
  const { error } = await db
    .from('email_templates')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .upsert({ tenant_id: tenantId, type: input.type, locale: emailTemplateLanguage(input.locale), subject: input.subject, body: input.body, enabled: input.enabled, updated_at: new Date().toISOString() } as any, { onConflict: 'tenant_id,type,locale' })
  if (error) throw error
}
