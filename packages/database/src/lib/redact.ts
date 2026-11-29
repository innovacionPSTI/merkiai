/**
 * HU-185 · Logging seguro (PCI DSS req. 3/10): nada de PAN, secretos, tokens ni
 * PII en los logs. `redactForLog` aplica dos capas:
 *   1. Por CLAVE (email, teléfono, documento, token, secret, card…), reutilizando
 *      la lista de `scrubContext` (error-reporter).
 *   2. Por VALOR (aunque la clave sea inocente): correos, secuencias de 13–19
 *      dígitos (posible PAN), `Bearer …`, JWTs y llaves con prefijo conocido.
 * `safeLog` emite JSON estructurado ya redactado. Puras salvo `safeLog`.
 */
import { SENSITIVE_KEYS } from './error-reporter'

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi
const PAN = /\b(?:\d[ -]?){13,19}\b/g
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi
const JWT = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/g
const KEYS = /\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{8,}|\bsb_(?:secret|publishable)_[A-Za-z0-9_-]{8,}|\bre_[A-Za-z0-9]{16,}/g

/** Enmascara patrones sensibles dentro de un texto. */
export function redactString(s: string): string {
  return s
    .replace(JWT, '[jwt]')
    .replace(BEARER, 'Bearer [redacted]')
    .replace(KEYS, '[key]')
    .replace(EMAIL, '[email]')
    .replace(PAN, (m) => (m.replace(/\D/g, '').length >= 13 ? '[pan]' : m))
}

/** Copia redactada de cualquier valor (recursivo, tope de profundidad). */
export function redactForLog(value: unknown, depth = 0): unknown {
  if (value == null) return value
  if (typeof value === 'string') return redactString(value)
  if (depth > 5) return '[…]'
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redactForLog(v, depth + 1))
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEYS.some((s) => k.toLowerCase().includes(s)) ? '[redacted]' : redactForLog(v, depth + 1)
    }
    return out
  }
  return value
}

/** Log estructurado y redactado. `level` error/warn → stderr; info → stdout. */
export function safeLog(level: 'info' | 'warn' | 'error', scope: string, message: string, data?: unknown): void {
  try {
    const line = JSON.stringify({ level, scope, message: redactString(message), ...(data !== undefined ? { data: redactForLog(data) } : {}), at: new Date().toISOString() })
    // eslint-disable-next-line no-console
    if (level === 'info') console.info(line)
    // eslint-disable-next-line no-console
    else if (level === 'warn') console.warn(line)
    // eslint-disable-next-line no-console
    else console.error(line)
  } catch { /* loguear nunca debe lanzar */ }
}
