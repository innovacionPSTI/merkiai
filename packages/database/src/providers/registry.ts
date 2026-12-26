/**
 * Registry declarativo de proveedores (ADR-004 · HU-276).
 *
 * Cada proveedor describe: etiqueta, descripción, campos de credenciales (para
 * render del wizard en el admin), detección de entorno y claves requeridas para
 * poder activarse. Agregar un proveedor nuevo = una entrada aquí (la UI y la
 * resolución lo toman sin cambios de código). Server-safe (sin React).
 *
 * Las CLAVES de `credentials` son genéricas y estables (p. ej. 'public_key').
 * El mapeo a cada Gateway concreto vive en providers/payment/index.ts.
 */
import type { IntegrationEnv } from '../queries/integration-instances'

export interface ProviderField {
  key: string
  label: string
  type: 'text' | 'secret'
  placeholder?: string
  hint?: string
  /** Requerido para poder ACTIVAR (no solo guardar). */
  required?: boolean
}

export interface ProviderDef {
  kind: 'payment' | 'shipping' | 'email' | 'marketing' | 'invoicing' | 'messaging'
  provider: string
  label: string
  description: string
  fields: ProviderField[]
  /** Detecta el entorno a partir de las credenciales/ajustes ya ingresados. */
  detectEnv: (creds: Record<string, string | undefined>, settings?: Record<string, unknown>) => IntegrationEnv | 'unknown'
  /** Claves de credenciales requeridas para activar. */
  requiredKeys: string[]
}

const byPrefix = (v: string | undefined, prodPrefixes: string[], testPrefixes: string[]): IntegrationEnv | 'unknown' => {
  if (!v) return 'unknown'
  if (prodPrefixes.some((p) => v.startsWith(p))) return 'production'
  if (testPrefixes.some((p) => v.startsWith(p))) return 'test'
  return 'unknown'
}

export const PAYMENT_PROVIDERS: ProviderDef[] = [
  {
    kind: 'payment',
    provider: 'wompi',
    label: 'Wompi',
    description: 'Tarjeta débito/crédito, PSE, Bancolombia Button',
    fields: [
      { key: 'public_key',       label: 'Llave pública (pub_…)',       type: 'text',   placeholder: 'pub_test_… o pub_prod_…', hint: 'Visible en el frontend.', required: true },
      { key: 'private_key',      label: 'Llave privada (prv_…)',       type: 'secret', placeholder: 'prv_test_… o prv_prod_…', hint: 'Re-consulta de transacciones. Nunca se expone.' },
      { key: 'integrity_secret', label: 'Llave de integridad',          type: 'secret', placeholder: 'test_integrity_… o prod_integrity_…', hint: 'Firma del checkout. Panel Wompi → Integridad (no es la de eventos).', required: true },
      { key: 'events_secret',    label: 'Llave de eventos (webhooks)',  type: 'secret', placeholder: 'test_events_… o prod_events_…', hint: 'Verifica el webhook. Panel Wompi → Webhooks.' },
    ],
    detectEnv: (c) => byPrefix(c.public_key, ['pub_prod'], ['pub_test']),
    requiredKeys: ['public_key', 'integrity_secret'],
  },
  {
    kind: 'payment',
    provider: 'mercadopago',
    label: 'MercadoPago',
    description: 'Tarjeta, efectivo, Nequi, Daviplata',
    fields: [
      { key: 'public_key',     label: 'Public Key',     type: 'text',   placeholder: 'TEST-… o APP_USR-…', hint: 'Checkout Brick. Panel MP → Credenciales.' },
      { key: 'access_token',   label: 'Access Token',   type: 'secret', placeholder: 'TEST-… o APP_USR-…', hint: 'Credencial privada de servidor.', required: true },
      { key: 'webhook_secret', label: 'Clave del webhook (x-signature)', type: 'secret', placeholder: 'Clave secreta de la firma', hint: 'Opcional (el estado se re-consulta a la API).' },
    ],
    detectEnv: (c) => byPrefix(c.public_key || c.access_token, ['APP_USR'], ['TEST']),
    requiredKeys: ['access_token'],
  },
  {
    kind: 'payment',
    provider: 'tucompra',
    label: 'Tu Compra',
    description: 'Tarjeta, efectivo, Nequi, PSE',
    fields: [
      { key: 'user',           label: 'Usuario',                 type: 'text',   placeholder: 'Usuario de autenticación', required: true },
      { key: 'password',       label: 'Contraseña (clave)',      type: 'secret', placeholder: 'Clave de autenticación', required: true },
      { key: 'terminal',       label: 'Terminal (Id Sistema)',   type: 'text',   placeholder: 'Terminal / Id Sistema', required: true },
      { key: 'encryption_key', label: 'Llave de encriptación',   type: 'secret', placeholder: 'Llave de encriptación (MD5)', hint: 'Verifica la firma de la URL de Confirmación.' },
    ],
    // El entorno de Tu Compra se define por la URL del API (en settings).
    detectEnv: (_c, s) => {
      const url = (s?.api_url as string | undefined) ?? ''
      if (/ws2\.tucompra\.com\.co/.test(url)) return 'production'
      if (url) return 'test'
      return 'unknown'
    },
    requiredKeys: ['user', 'password', 'terminal'],
  },
  {
    kind: 'payment',
    provider: 'bold',
    label: 'Bold',
    description: 'Tarjeta, PSE, Nequi, Botón Bancolombia',
    fields: [
      { key: 'api_key',    label: 'Llave de identidad (API key)', type: 'secret', placeholder: 'Llave de identidad Bold', hint: 'x-api-key al crear links.', required: true },
      { key: 'secret_key', label: 'Llave secreta (webhook)',      type: 'secret', placeholder: 'Llave secreta Bold', hint: 'Firma HMAC del webhook. En sandbox va vacía.' },
    ],
    detectEnv: (_c, s) => ((s?.sandbox ?? true) ? 'test' : 'production'),
    requiredKeys: ['api_key'],
  },
  // E6 · HU-108 · pasarela internacional (tarjetas de todo el mundo, Apple/Google Pay).
  {
    kind: 'payment',
    provider: 'stripe',
    label: 'Stripe',
    description: 'Tarjetas internacionales, Apple Pay y Google Pay en más de 130 monedas',
    fields: [
      { key: 'secret_key',     label: 'Llave secreta', type: 'secret', placeholder: 'sk_test_… o sk_live_…', hint: 'Dashboard de Stripe → Desarrolladores → Claves de API. Puede ser una llave restringida (rk_…) con permiso de Checkout Sessions y Refunds.', required: true },
      { key: 'webhook_secret', label: 'Secreto del webhook', type: 'secret', placeholder: 'whsec_…', hint: 'Desarrolladores → Webhooks → agrega https://<dominio-de-tu-tienda>/api/webhooks/stripe con los eventos checkout.session.* y copia aquí su «Signing secret».', required: true },
    ],
    detectEnv: (c) => byPrefix(c.secret_key, ['sk_live_', 'rk_live_'], ['sk_test_', 'rk_test_']),
    requiredKeys: ['secret_key', 'webhook_secret'],
  },
  // E6 · HU-108 · PayPal (saldo PayPal y tarjetas) para compradores internacionales.
  {
    kind: 'payment',
    provider: 'paypal',
    label: 'PayPal',
    description: 'Saldo PayPal y tarjetas para compradores de otros países (USD, EUR, MXN, BRL, CAD, GBP)',
    fields: [
      { key: 'client_id',     label: 'Client ID', type: 'text', placeholder: 'Client ID de tu app de PayPal', hint: 'developer.paypal.com → Apps & Credentials (usa la pestaña Sandbox o Live según el entorno).', required: true },
      { key: 'client_secret', label: 'Secret', type: 'secret', placeholder: 'Secret de la app', required: true },
      { key: 'environment',   label: 'Entorno', type: 'text', placeholder: 'sandbox o live', hint: 'Escribe «live» para cobrar de verdad; cualquier otro valor usa el sandbox.', required: true },
      { key: 'webhook_id',    label: 'Webhook ID', type: 'text', placeholder: 'Id del webhook (p. ej. 8PT597110X687430LKGECATA)', hint: 'En tu app → Webhooks agrega https://<dominio-de-tu-tienda>/api/webhooks/paypal con los eventos PAYMENT.CAPTURE.* y CHECKOUT.ORDER.APPROVED y copia aquí su id. Sin él no se aceptan notificaciones.', required: true },
    ],
    detectEnv: (c) => ((c.environment ?? '').trim().toLowerCase() === 'live' ? 'production' : c.environment ? 'test' : 'unknown'),
    requiredKeys: ['client_id', 'client_secret', 'environment', 'webhook_id'],
  },
  // HU-442 · PayZen/Lyra con la tienda PROPIA del comerciante (Modelo A · BYO).
  {
    kind: 'payment',
    provider: 'payzen',
    label: 'PayZen (Lyra)',
    description: 'Tarjeta débito/crédito y PSE con tu propia tienda PayZen',
    fields: [
      { key: 'shop_id',  label: 'Identificador de tienda', type: 'text',   placeholder: '12345678', hint: 'Back Office PayZen → Configuración → Tienda → Claves de API REST (usuario).', required: true },
      { key: 'password', label: 'Contraseña de la API REST', type: 'secret', placeholder: 'testpassword_… o prodpassword_…', hint: 'Misma pantalla. También firma las notificaciones (IPN).', required: true },
    ],
    detectEnv: (c) => byPrefix(c.password, ['prodpassword_'], ['testpassword_']),
    requiredKeys: ['shop_id', 'password'],
  },
  // HU-441 · "Merkiai Pagos" (Modelo B): tienda PayZen GESTIONADA por Merkiai. El
  // comerciante no ingresa credenciales: el operador la da de alta en la consola y
  // el storefront las obtiene del control plane en cada cobro (nunca en esta BD).
  {
    kind: 'payment',
    provider: 'merkiai_pagos',
    label: 'Merkiai Pagos',
    description: 'Tarjeta y PSE sin trámites con la pasarela gestionada por Merkiai. El dinero llega directo a tu cuenta; se cobra una comisión por venta. Pide la activación a tu asesor.',
    fields: [],
    detectEnv: () => 'production',
    requiredKeys: [],
  },
]

export const SHIPPING_PROVIDERS: ProviderDef[] = [
  {
    kind: 'shipping',
    provider: 'skydropx',
    label: 'Skydropx',
    description: 'Cotización y generación de guías con múltiples transportadoras',
    fields: [
      { key: 'client_id',       label: 'Client ID',           type: 'text',   placeholder: 'Client ID de Skydropx', required: true },
      { key: 'client_secret',   label: 'Client Secret',       type: 'secret', placeholder: 'Client Secret de Skydropx', required: true },
      { key: 'address_from_id', label: 'ID dirección de origen', type: 'text', placeholder: 'ID de la dirección de recogida' },
      { key: 'webhook_secret',  label: 'Clave secreta HMAC del webhook (recomendado)', type: 'secret', hint: 'Skydropx → Webhooks (Envíos), método "HMAC": pega aquí la MISMA clave secreta. Firma HMAC-SHA512 del cuerpo. Deja el header en "Authorization".' },
      { key: 'webhook_token',   label: 'Token Bearer del webhook (alternativa)', type: 'secret', hint: 'Solo si usas el método "Token" en Skydropx (menos seguro): copia el token que genera Skydropx y pégalo aquí. Usa esto O la clave HMAC, no ambos.' },
    ],
    // El entorno de Skydropx se define por la URL base (en settings).
    detectEnv: (_c, s) => {
      const url = (s?.base_url as string | undefined) ?? ''
      if (/sandbox|demo/i.test(url)) return 'test'
      if (url) return 'production'
      return 'unknown'
    },
    requiredKeys: ['client_id', 'client_secret'],
  },
]

export const EMAIL_PROVIDERS: ProviderDef[] = [
  {
    kind: 'email',
    provider: 'resend',
    label: 'Resend',
    description: 'Envío de correos transaccionales (confirmaciones, guías, bienvenida)',
    fields: [
      { key: 'api_key',    label: 'API Key (re_…)',       type: 'secret', placeholder: 're_…', hint: 'Panel Resend → API Keys.', required: true },
      { key: 'from_email', label: 'Correo remitente (from)', type: 'text', placeholder: 'pedidos@mitienda.com', hint: 'Debe ser de un dominio verificado en Resend.', required: true },
      { key: 'webhook_secret', label: 'Secreto del webhook (whsec_…)', type: 'secret', placeholder: 'whsec_…', hint: 'Opcional (rebotes y quejas). Resend → Webhooks → crea uno a https://<dominio-de-la-tienda>/api/webhooks/email con los eventos email.bounced y email.complained, y pega aquí su «Signing secret».' },
    ],
    detectEnv: () => 'production',
    requiredKeys: ['api_key', 'from_email'],
  },
  {
    kind: 'email',
    provider: 'smtp',
    label: 'Servidor SMTP',
    description: 'Tu propio servidor de correo (Postfix, Mailcow, Exchange…) o cualquier proveedor con SMTP: Amazon SES, Brevo, SendGrid, Postmark, Mailgun.',
    fields: [
      { key: 'host',          label: 'Servidor (host)',      type: 'text',   placeholder: 'smtp.mitienda.com', required: true },
      { key: 'port',          label: 'Puerto',               type: 'text',   placeholder: '587', hint: '587 con STARTTLS (recomendado) o 465 con TLS.' },
      { key: 'security',      label: 'Seguridad',            type: 'text',   placeholder: 'starttls', hint: 'starttls (puerto 587) o tls (puerto 465). Nunca sin cifrado.' },
      { key: 'username',      label: 'Usuario',              type: 'text',   placeholder: 'pedidos@mitienda.com' },
      { key: 'password',      label: 'Contraseña',           type: 'secret', hint: 'Se guarda cifrada. Nunca se muestra.' },
      { key: 'from_email',    label: 'Correo remitente (from)', type: 'text', placeholder: 'pedidos@mitienda.com', required: true },
      { key: 'dkim_selector', label: 'Selector DKIM',        type: 'text',   placeholder: 'mail', hint: 'El selector con el que tu servidor firma (p. ej. mail, s1, default). Se usa para verificar el dominio.' },
      { key: 'spf_include',   label: 'Mecanismo SPF esperado', type: 'text', placeholder: 'include:amazonses.com o ip4:203.0.113.10', hint: 'Opcional. Si lo indicas, comprobamos que tu SPF lo incluya.' },
    ],
    detectEnv: () => 'production',
    requiredKeys: ['host', 'from_email'],
  },
]

/** E22 · HU-332 · email-marketing (contactos + listas que disparan secuencias). */
export const MARKETING_PROVIDERS: ProviderDef[] = [
  {
    kind: 'marketing',
    provider: 'brevo',
    label: 'Brevo',
    description: 'Contactos y secuencias de email-marketing: cada lead, solicitud o suscriptor que lo autorice se agrega a la lista que elijas y Brevo dispara la automatización.',
    fields: [
      { key: 'api_key',        label: 'API Key (xkeysib-…)', type: 'secret', placeholder: 'xkeysib-…', hint: 'Brevo → SMTP & API → API Keys.', required: true },
      { key: 'list_leads',     label: 'ID de lista para leads de formularios', type: 'text', placeholder: '3', hint: 'Contacts → Lists → ID (número).' },
      { key: 'list_requests',  label: 'ID de lista para solicitudes (trámites)', type: 'text', placeholder: '4' },
      { key: 'list_customers', label: 'ID de lista para suscriptores del newsletter', type: 'text', placeholder: '5' },
      { key: 'newsletter_from_platform', label: 'Envío los boletines desde Brevo (si/no)', type: 'text', placeholder: 'no', hint: '«si» = el panel ya no envía boletines (Newsletter → Enviar campaña queda bloqueado) para que nadie reciba dos.' },
      { key: 'webhook_token', label: 'Token del webhook de bajas', type: 'secret', placeholder: 'mínimo 16 caracteres', hint: 'Opcional. Inventa una clave larga y registra en la plataforma el webhook https://<dominio-de-la-tienda>/api/webhooks/newsletter?token=<esta clave> para que las bajas hechas allá se reflejen aquí.' },
    ],
    detectEnv: () => 'production',
    requiredKeys: ['api_key'],
  },
  {
    kind: 'marketing',
    provider: 'beehiiv',
    label: 'Beehiiv',
    description: 'Newsletter en Beehiiv: los suscriptores del sitio (y quienes autoricen novedades en formularios y solicitudes) se agregan a tu publicación; las bajas se sincronizan en ambos sentidos.',
    fields: [
      { key: 'api_key',        label: 'API Key', type: 'secret', placeholder: 'Clave de API de Beehiiv', hint: 'Beehiiv → Settings → API.', required: true },
      { key: 'publication_id', label: 'ID de la publicación', type: 'text', placeholder: 'pub_…', hint: 'Beehiiv → Settings → API → Publication ID.', required: true },
      { key: 'sync_scope', label: 'Contactos a sincronizar (boletin/todos)', type: 'text', placeholder: 'boletin', hint: '«boletin» (recomendado) = solo quien se suscribe al boletín. «todos» = también formularios, solicitudes y membresías con autorización de novedades, marcados con su origen.' },
      { key: 'newsletter_from_platform', label: 'Envío los boletines desde esta plataforma (si/no)', type: 'text', placeholder: 'si', hint: '«si» = el panel ya no envía boletines (Newsletter → Enviar campaña queda bloqueado) para que nadie reciba dos.' },
      { key: 'double_opt_in',  label: 'Doble confirmación (si/no)', type: 'text', placeholder: 'si', hint: '«si» = Beehiiv envía el correo de confirmación antes de activar la suscripción.' },
      { key: 'webhook_token', label: 'Token del webhook de bajas', type: 'secret', placeholder: 'mínimo 16 caracteres', hint: 'Opcional. Inventa una clave larga y registra en la plataforma el webhook https://<dominio-de-la-tienda>/api/webhooks/newsletter?token=<esta clave> para que las bajas hechas allá se reflejen aquí.' },
    ],
    detectEnv: () => 'production',
    requiredKeys: ['api_key', 'publication_id'],
  },
  {
    kind: 'marketing',
    provider: 'mailchimp',
    label: 'Mailchimp',
    description: 'Audiencia de Mailchimp: altas del sitio como miembros (con doble confirmación si la activas) y bajas sincronizadas en ambos sentidos.',
    fields: [
      { key: 'api_key',       label: 'API Key (…-us21)', type: 'secret', placeholder: 'xxxxxxxx-us21', hint: 'Mailchimp → Profile → Extras → API keys. Termina en tu centro de datos.', required: true },
      { key: 'list_id',       label: 'ID de la audiencia', type: 'text', placeholder: 'a1b2c3d4e5', hint: 'Audience → Settings → Audience name and defaults → Audience ID.', required: true },
      { key: 'sync_scope', label: 'Contactos a sincronizar (boletin/todos)', type: 'text', placeholder: 'boletin', hint: '«boletin» (recomendado) = solo quien se suscribe al boletín. «todos» = también formularios, solicitudes y membresías con autorización de novedades, marcados con su origen.' },
      { key: 'newsletter_from_platform', label: 'Envío los boletines desde esta plataforma (si/no)', type: 'text', placeholder: 'si', hint: '«si» = el panel ya no envía boletines (Newsletter → Enviar campaña queda bloqueado) para que nadie reciba dos.' },
      { key: 'double_opt_in', label: 'Doble confirmación (si/no)', type: 'text', placeholder: 'si', hint: '«si» = queda «pendiente» hasta que la persona confirme desde el correo de Mailchimp.' },
      { key: 'webhook_token', label: 'Token del webhook de bajas', type: 'secret', placeholder: 'mínimo 16 caracteres', hint: 'Opcional. Inventa una clave larga y registra en la plataforma el webhook https://<dominio-de-la-tienda>/api/webhooks/newsletter?token=<esta clave> para que las bajas hechas allá se reflejen aquí.' },
    ],
    detectEnv: () => 'production',
    requiredKeys: ['api_key', 'list_id'],
  },
]

/**
 * E6 · HU-166 · facturación electrónica. Contrato agnóstico en
 * providers/invoicing; los proveedores tecnológicos reales se agregan aquí y en
 * `getInvoicingProvider` sin tocar el resto. `simulado` solo opera en pruebas.
 */
export const INVOICING_PROVIDERS: ProviderDef[] = [
  {
    kind: 'invoicing',
    provider: 'simulado',
    label: 'Simulado (solo pruebas)',
    description: 'Emite documentos de prueba sin enviarlos a la autoridad fiscal: sirve para verificar datos, numeración y el flujo completo antes de conectar un proveedor tecnológico.',
    fields: [],
    detectEnv: () => 'test',
    requiredKeys: [],
  },
]

/** E8 · HU-153 · avisos del pedido por WhatsApp / SMS (solo a quien lo autorizó en el checkout). */
export const MESSAGING_PROVIDERS: ProviderDef[] = [
  {
    kind: 'messaging',
    provider: 'whatsapp_cloud',
    label: 'WhatsApp (Cloud API de Meta)',
    description: 'Avisos de pago, envío y entrega por WhatsApp con plantillas aprobadas por Meta. Cada plantilla recibe {{1}} nombre, {{2}} pedido, {{3}} tienda y {{4}} total o guía.',
    fields: [
      { key: 'access_token',       label: 'Token de acceso (permanente)', type: 'secret', placeholder: 'EAAG…', hint: 'Meta Business → Usuarios del sistema → Generar token con whatsapp_business_messaging.', required: true },
      { key: 'phone_number_id',    label: 'ID del número de teléfono', type: 'text', placeholder: '123456789012345', hint: 'WhatsApp Manager → Números de teléfono → ID.', required: true },
      { key: 'template_language',  label: 'Idioma de las plantillas', type: 'text', placeholder: 'es', hint: 'Código del idioma con que aprobaste las plantillas (es, es_MX, en_US…).' },
      { key: 'template_paid',      label: 'Plantilla · pago recibido', type: 'text', placeholder: 'pedido_pagado' },
      { key: 'template_shipped',   label: 'Plantilla · pedido enviado', type: 'text', placeholder: 'pedido_enviado' },
      { key: 'template_delivered', label: 'Plantilla · pedido entregado', type: 'text', placeholder: 'pedido_entregado' },
    ],
    detectEnv: () => 'production',
    requiredKeys: ['access_token', 'phone_number_id'],
  },
  {
    kind: 'messaging',
    provider: 'twilio_sms',
    label: 'SMS (Twilio)',
    description: 'Avisos de pago, envío y entrega por SMS.',
    fields: [
      { key: 'account_sid', label: 'Account SID', type: 'text', placeholder: 'AC…', required: true },
      { key: 'auth_token',  label: 'Auth Token', type: 'secret', placeholder: 'Token de Twilio', required: true },
      { key: 'from_number', label: 'Número remitente (E.164)', type: 'text', placeholder: '+15005550006', hint: 'Número o remitente habilitado en tu cuenta de Twilio.', required: true },
    ],
    detectEnv: (c) => byPrefix(c.account_sid, ['AC'], ['test']),
    requiredKeys: ['account_sid', 'auth_token', 'from_number'],
  },
]

const ALL_PROVIDERS: Record<ProviderDef['kind'], ProviderDef[]> = {
  payment: PAYMENT_PROVIDERS,
  shipping: SHIPPING_PROVIDERS,
  email: EMAIL_PROVIDERS,
  marketing: MARKETING_PROVIDERS,
  invoicing: INVOICING_PROVIDERS,
  messaging: MESSAGING_PROVIDERS,
}

export function providersFor(kind: ProviderDef['kind']): ProviderDef[] {
  return ALL_PROVIDERS[kind] ?? []
}

export function getProviderDef(kind: ProviderDef['kind'], provider: string): ProviderDef | undefined {
  return providersFor(kind).find((p) => p.provider === provider)
}

/** ¿Las credenciales cumplen los requeridos para activar? Devuelve las faltantes. */
export function missingRequired(def: ProviderDef, creds: Record<string, string | undefined>): string[] {
  return def.requiredKeys.filter((k) => !creds[k] || !String(creds[k]).trim())
}
