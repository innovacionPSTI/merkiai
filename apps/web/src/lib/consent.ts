/**
 * HU-152 · Consentimiento de cookies y telemetría (Ley 1581 / GDPR-like).
 *
 * Categorías:
 *  - essential: sesión, carrito, idioma, favoritos (siempre activas; sin ellas la
 *    tienda no funciona).
 *  - analytics: medición de uso y rendimiento (Vercel Analytics, Core Web Vitals) y
 *    eventos de comportamiento de la tienda (HU-136: vistas, búsquedas, carrito, compras).
 *  - marketing: píxeles publicitarios (reservado; hoy ninguno).
 * La decisión vive en la cookie `mk_consent` (180 días) para que el servidor la
 * lea sin parpadeo; revocable en cualquier momento. PURO.
 */
export const CONSENT_COOKIE = 'mk_consent'
export const CONSENT_VERSION = 1
export const CONSENT_MAX_AGE = 60 * 60 * 24 * 180

export type ConsentCategory = 'analytics' | 'marketing'

export interface Consent {
  v: number
  analytics: boolean
  marketing: boolean
  /** Momento de la decisión (ISO). */
  at: string
}

export function makeConsent(choice: { analytics: boolean; marketing: boolean }, now = new Date()): Consent {
  return { v: CONSENT_VERSION, analytics: !!choice.analytics, marketing: !!choice.marketing, at: now.toISOString() }
}

/** Lee la cookie; `null` si no hay decisión válida (o es de una versión anterior → se vuelve a preguntar). */
export function parseConsent(raw: string | null | undefined): Consent | null {
  if (!raw) return null
  try {
    const o = JSON.parse(decodeURIComponent(raw)) as Partial<Consent>
    if (o?.v !== CONSENT_VERSION || typeof o.analytics !== 'boolean' || typeof o.marketing !== 'boolean') return null
    return { v: CONSENT_VERSION, analytics: o.analytics, marketing: o.marketing, at: typeof o.at === 'string' ? o.at : '' }
  } catch {
    return null
  }
}

export function serializeConsent(c: Consent): string {
  return encodeURIComponent(JSON.stringify(c))
}

/** ¿Se permite la categoría? Sin decisión → no (opt-in). */
export function allows(consent: Consent | null, category: ConsentCategory): boolean {
  return !!consent && consent[category] === true
}

/** Cadena `document.cookie` para guardar la decisión. */
export function consentCookieString(c: Consent, secure = true): string {
  return `${CONSENT_COOKIE}=${serializeConsent(c)}; path=/; max-age=${CONSENT_MAX_AGE}; samesite=lax${secure ? '; secure' : ''}`
}
