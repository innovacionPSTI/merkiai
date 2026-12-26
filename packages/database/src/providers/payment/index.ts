/**
 * Payment Gateway Factory
 *
 * Solo UNA pasarela puede estar activa a la vez: `payment_config.active_provider`
 * ('none' | 'wompi' | 'mercadopago' | 'tucompra'), igual que shipping_config.provider.
 *
 * ┌───────────────────────────────────────────────────────────────────┐
 * │  method        │  Gateway               │  Activa cuando…         │
 * ├───────────────────────────────────────────────────────────────────┤
 * │  'wompi'       │  WompiGateway          │  active_provider='wompi'│
 * │  'mercadopago' │  MercadoPagoGateway    │  = 'mercadopago'        │
 * │  'tucompra'    │  TuCompraGateway       │  = 'tucompra'           │
 * └───────────────────────────────────────────────────────────────────┘
 *
 * Adding a new gateway:
 *   1. Create src/providers/payment/<Name>Gateway.ts implementing PaymentGateway.
 *   2. Add credentials to payment_config (migration + types.ts) + al CHECK de active_provider.
 *   3. Add a case below.
 *   4. Add la opción al selector "Proveedor activo" en admin PaymentConfigForm.
 */

import type { PaymentConfig } from '../../types'
import { WompiGateway } from './WompiGateway'
import { MercadoPagoGateway } from './MercadoPagoGateway'
import { TuCompraGateway } from './TuCompraGateway'
import { BoldGateway } from './BoldGateway'
import { PayzenGateway } from './PayzenGateway'
import { StripeGateway } from './StripeGateway'
import { PayPalGateway } from './PayPalGateway'
import type { PaymentGateway } from './types'

export type { PaymentGateway, CreatePaymentParams, PaymentStatus, WebhookPaymentData } from './types'
export { WompiGateway } from './WompiGateway'
export type { WompiConfig } from './WompiGateway'
export { MercadoPagoGateway } from './MercadoPagoGateway'
export type { MercadoPagoConfig } from './MercadoPagoGateway'
export { TuCompraGateway } from './TuCompraGateway'
export type { TuCompraConfig } from './TuCompraGateway'
export { BoldGateway } from './BoldGateway'
export type { BoldConfig } from './BoldGateway'
export { PayzenGateway, payzenEnvFromPassword, parsePayzenIpn } from './PayzenGateway'
export type { PayzenConfig } from './PayzenGateway'
export { StripeGateway, verifyStripeSignature, stripeMinorUnits, stripeMajorUnits } from './StripeGateway'
export type { StripeConfig } from './StripeGateway'
export { PayPalGateway, paypalAmount, isPayPalId, isPayPalCertUrl, PAYPAL_SIGNATURE_HEADERS } from './PayPalGateway'
export type { PayPalConfig, PayPalCaptureResult } from './PayPalGateway'

/**
 * Returns the PaymentGateway implementation for the given method.
 * Validates that the gateway is active and credentials are present.
 * Throws with a user-friendly error message on failure.
 */
export function getPaymentGateway(
  method: string,
  config: PaymentConfig,
): PaymentGateway {
  switch (method) {
    case 'wompi': {
      if (config.active_provider !== 'wompi') {
        throw new Error('Wompi no está activo. Actívalo en Configuración → Pagos.')
      }
      if (!config.wompi_public_key || !config.wompi_integrity_secret) {
        throw new Error('Wompi: faltan credenciales (public_key o integrity_secret).')
      }
      return new WompiGateway({
        publicKey: config.wompi_public_key,
        integritySecret: config.wompi_integrity_secret,
        eventsSecret: config.wompi_events_secret ?? undefined,
        privateKey: config.wompi_private_key ?? undefined,
      })
    }

    case 'mercadopago': {
      if (config.active_provider !== 'mercadopago') {
        throw new Error('MercadoPago no está activo. Actívalo en Configuración → Pagos.')
      }
      if (!config.mercadopago_access_token) {
        throw new Error('MercadoPago: falta el access token.')
      }
      return new MercadoPagoGateway({
        accessToken: config.mercadopago_access_token,
        publicKey: config.mercadopago_public_key ?? undefined,
      })
    }

    case 'tucompra': {
      if (config.active_provider !== 'tucompra') {
        throw new Error('Tu Compra no está activo. Actívalo en Configuración → Pagos.')
      }
      if (!config.tucompra_user || !config.tucompra_password || !config.tucompra_terminal) {
        throw new Error('Tu Compra: faltan credenciales (usuario, clave o terminal).')
      }
      return new TuCompraGateway({
        usuario:   config.tucompra_user,
        clave:     config.tucompra_password,
        terminal:  config.tucompra_terminal,
        apiUrl:    config.tucompra_api_url ?? undefined,
        publicKey: config.tucompra_public_key ?? undefined,
        encryptionKey: config.tucompra_encryption_key ?? undefined,
      })
    }

    case 'bold': {
      if (config.active_provider !== 'bold') {
        throw new Error('Bold no está activo. Actívalo en Configuración → Pagos.')
      }
      if (!config.bold_api_key || !config.bold_secret_key) {
        throw new Error('Bold: faltan credenciales (api_key o secret_key).')
      }
      return new BoldGateway({
        apiKey:    config.bold_api_key,
        secretKey: config.bold_secret_key,
        sandbox:   config.bold_sandbox ?? true,
      })
    }

    default:
      throw new Error(`Pasarela de pago desconocida: "${method}"`)
  }
}

/**
 * Construye un PaymentGateway desde las credenciales GENÉRICAS de una instancia
 * (ADR-004). Las claves son las del registry ('public_key', 'access_token', …).
 */
export function gatewayFromInstance(
  provider: string,
  creds: Record<string, string | undefined>,
  settings: Record<string, unknown> = {},
): PaymentGateway {
  switch (provider) {
    case 'wompi':
      if (!creds.public_key || !creds.integrity_secret) throw new Error('Wompi: faltan credenciales (public_key o integrity_secret).')
      return new WompiGateway({ publicKey: creds.public_key, integritySecret: creds.integrity_secret, eventsSecret: creds.events_secret, privateKey: creds.private_key })
    case 'mercadopago':
      if (!creds.access_token) throw new Error('MercadoPago: falta el access token.')
      return new MercadoPagoGateway({ accessToken: creds.access_token, publicKey: creds.public_key })
    case 'tucompra':
      if (!creds.user || !creds.password || !creds.terminal) throw new Error('Tu Compra: faltan credenciales (usuario, clave o terminal).')
      return new TuCompraGateway({ usuario: creds.user, clave: creds.password, terminal: creds.terminal, apiUrl: (settings.api_url as string | undefined) ?? undefined, publicKey: creds.public_key, encryptionKey: creds.encryption_key })
    case 'bold':
      if (!creds.api_key) throw new Error('Bold: falta la API key.')
      return new BoldGateway({ apiKey: creds.api_key, secretKey: creds.secret_key ?? '', sandbox: (settings.sandbox as boolean | undefined) ?? true })
    case 'stripe': // E6 · HU-108 · pasarela internacional
      if (!creds.secret_key) throw new Error('Stripe: falta la llave secreta.')
      return new StripeGateway({ secretKey: creds.secret_key, webhookSecret: creds.webhook_secret })
    case 'paypal': { // E6 · HU-108
      if (!creds.client_id || !creds.client_secret) throw new Error('PayPal: faltan credenciales (client id o secret).')
      const environment = (creds.environment ?? '').trim().toLowerCase() === 'live' ? 'live' : 'sandbox'
      return new PayPalGateway({ clientId: creds.client_id, clientSecret: creds.client_secret, environment, webhookId: creds.webhook_id })
    }
    case 'payzen':
    case 'merkiai_pagos': // HU-441: mismas credenciales PayZen, hidratadas desde la consola
      if (!creds.shop_id || !creds.password) throw new Error('PayZen: faltan credenciales (id de tienda o contraseña).')
      return new PayzenGateway({ shopId: creds.shop_id, password: creds.password, apiUrl: (settings.api_url as string | undefined) || undefined })
    default:
      throw new Error(`Pasarela de pago desconocida: "${provider}"`)
  }
}

/** Mapea payment_config (legacy, columnas fijas) → credenciales genéricas por proveedor. */
export function legacyCredentials(provider: string, cfg: PaymentConfig): { credentials: Record<string, string | undefined>; settings: Record<string, unknown> } {
  switch (provider) {
    case 'wompi':
      return { credentials: { public_key: cfg.wompi_public_key ?? undefined, private_key: cfg.wompi_private_key ?? undefined, integrity_secret: cfg.wompi_integrity_secret ?? undefined, events_secret: cfg.wompi_events_secret ?? undefined }, settings: {} }
    case 'mercadopago':
      return { credentials: { access_token: cfg.mercadopago_access_token ?? undefined, public_key: cfg.mercadopago_public_key ?? undefined, webhook_secret: cfg.mercadopago_webhook_secret ?? undefined }, settings: {} }
    case 'tucompra':
      return { credentials: { user: cfg.tucompra_user ?? undefined, password: cfg.tucompra_password ?? undefined, terminal: cfg.tucompra_terminal ?? undefined, public_key: cfg.tucompra_public_key ?? undefined, encryption_key: cfg.tucompra_encryption_key ?? undefined }, settings: { api_url: cfg.tucompra_api_url ?? undefined, methods: cfg.tucompra_methods ?? [] } }
    case 'bold':
      return { credentials: { api_key: cfg.bold_api_key ?? undefined, secret_key: cfg.bold_secret_key ?? undefined }, settings: { sandbox: cfg.bold_sandbox ?? true } }
    default:
      return { credentials: {}, settings: {} }
  }
}

export type ActivePaymentProvider = 'none' | 'wompi' | 'mercadopago' | 'tucompra' | 'bold'

/**
 * Devuelve la pasarela activa (única) SOLO si además tiene sus credenciales
 * completas. Fail-closed: si active_provider apunta a una pasarela sin
 * credenciales, devuelve 'none' (no se puede cobrar → validación manual).
 *
 * Esta es la fuente de verdad del servidor: el checkout NUNCA debe confiar en
 * el método enviado por el cliente, sino derivarlo de aquí.
 */
export function getActiveProvider(config: PaymentConfig): ActivePaymentProvider {
  switch (config.active_provider) {
    case 'wompi':
      return config.wompi_public_key && config.wompi_integrity_secret ? 'wompi' : 'none'
    case 'mercadopago':
      return config.mercadopago_access_token ? 'mercadopago' : 'none'
    case 'tucompra':
      return config.tucompra_user && config.tucompra_password && config.tucompra_terminal ? 'tucompra' : 'none'
    case 'bold':
      return config.bold_api_key && config.bold_secret_key ? 'bold' : 'none'
    default:
      return 'none'
  }
}

/**
 * Lista de pasarelas disponibles para el checkout. Con el modelo de pasarela
 * única, devuelve `[activa]` o `[]` (cuando es 'none' → pago manual).
 */
export function getActiveGateways(config: PaymentConfig): string[] {
  const active = getActiveProvider(config)
  return active === 'none' ? [] : [active]
}
export * from './recurring'
