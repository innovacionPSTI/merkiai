/**
 * Utilidades de email para apps/web.
 *
 * Las funciones compartidas (sendShippingNotification, sendStatusNotification,
 * EmailConfig) provienen de @merkiai/database y se re-exportan aquí para que los
 * callers internos no cambien su ruta de importación.
 *
 * Este archivo define únicamente las funciones exclusivas de la tienda web:
 * buildEmailConfig, sendOrderConfirmation, sendNewsletterConfirmation, sendWelcomeEmail.
 */

import { storefrontEmailLayout as baseTemplate, escapeEmailHtml as esc, emailFromName as fromName } from '@merkiai/database'

export type { EmailConfig } from '@merkiai/database'
export { sendShippingNotification, sendStatusNotification } from '@merkiai/database'
// HU-196 F2 · la confirmación del pedido y el envío idempotente viven en @merkiai/database (también los usa el panel).
export { sendOrderConfirmation, deliverStorefrontEmail } from '@merkiai/database'

import type { EmailConfig } from '@merkiai/database'
import { sendWithConfig } from '@merkiai/database'
import { createTranslator } from '@merkiai/i18n'

// ── sendEmail helper (privado — solo para funciones web-only) ────────────────

// HU-175 · envía por el proveedor de la tienda (Resend, SMTP…), no solo Resend.
async function sendEmail(
  config: EmailConfig,
  payload: { from: string; to: string[]; subject: string; html: string },
): Promise<void> {
  await sendWithConfig(config, payload)
}

// ── Helpers de plantilla (privados — solo usados en funciones web-only) ──────

// ── Funciones exclusivas de la tienda web ────────────────────────────────────

/** Construye un EmailConfig con siteUrl desde NEXT_PUBLIC_SITE_URL */
export function buildEmailConfig(
  apiKey: string,
  fromEmail: string,
  storeName?: string | null,
  emailProvider?: string | null,
  credentials?: Record<string, string | undefined> | null,
): EmailConfig {
  return {
    apiKey,
    fromEmail,
    storeName: storeName ?? undefined,
    siteUrl: process.env.NEXT_PUBLIC_SITE_URL,
    emailProvider: emailProvider ?? 'resend',
    credentials: credentials ?? null,
  }
}

const P = 'style="margin: 0 0 16px; color: #8a6a4a; font-size: 14px; font-family: sans-serif;"'
const H2 = 'style="margin: 0 0 8px; color: #614a2a; font-size: 20px; font-family: sans-serif;"'
const BTN = 'style="display: inline-block; background: #614a2a; color: #fff8ec; text-decoration: none; padding: 12px 28px; border-radius: 50px; font-size: 14px; font-weight: 600; font-family: sans-serif;"'

/** Email de confirmación de suscripción al newsletter (E28 · HU-465: en el idioma de la visita). */
export async function sendNewsletterConfirmation(
  to: string,
  config: EmailConfig,
  locale = 'es-CO',
): Promise<void> {
  const name    = config.storeName ?? 'Mi Tienda'
  const siteUrl = (config.siteUrl ?? process.env.NEXT_PUBLIC_SITE_URL ?? '').replace(/\/$/, '')
  const ts = createTranslator(locale, 'email.system')

  const content = `
    <h2 ${H2}>${ts('newsletter_title', { store: esc(name) })}</h2>
    <p ${P}>${ts('newsletter_body')}</p>
    <p style="margin: 0 0 24px; color: #8a6a4a; font-size: 14px; font-family: sans-serif;">${ts('newsletter_body2')}</p>
    ${siteUrl ? `
    <div style="text-align: center;">
      <a href="${esc(siteUrl)}/shop" ${BTN}>
        ${ts('newsletter_cta')}
      </a>
    </div>` : ''}
    <p style="margin: 24px 0 0; color: #8a6a4a; font-size: 12px; font-family: sans-serif; text-align: center;">
      ${ts('newsletter_ignore')}
    </p>`

  await sendEmail(config, {
    from: `${fromName(name)} <${config.fromEmail}>`,
    to: [to],
    subject: ts('newsletter_subject', { store: name }),
    html: baseTemplate(content, config, locale),
  })
}

/** Email de bienvenida al registrarse (E28 · HU-465: en el idioma de la visita). */
export async function sendWelcomeEmail(
  to: string,
  name: string,
  config: EmailConfig,
  locale = 'es-CO',
): Promise<void> {
  const storeName = config.storeName ?? 'Mi Tienda'
  const siteUrl   = (config.siteUrl ?? process.env.NEXT_PUBLIC_SITE_URL ?? '').replace(/\/$/, '')
  const ts = createTranslator(locale, 'email.system')

  const content = `
    <h2 ${H2}>${ts('welcome_title', { store: esc(storeName), name: esc(name) })}</h2>
    <p style="margin: 0 0 24px; color: #8a6a4a; font-size: 14px; font-family: sans-serif;">${ts('welcome_body')}</p>
    ${siteUrl ? `
    <div style="text-align: center;">
      <a href="${esc(siteUrl)}/shop" ${BTN}>
        ${ts('welcome_cta')}
      </a>
    </div>` : ''}`

  await sendEmail(config, {
    from: `${fromName(storeName)} <${config.fromEmail}>`,
    to: [to],
    subject: ts('welcome_subject', { store: storeName }),
    html: baseTemplate(content, config, locale),
  })
}

