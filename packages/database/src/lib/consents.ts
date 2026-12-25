/**
 * E8/E29 · HU-527 · Preferencias de comunicación por cliente (lógica PURA).
 * El historial es solo de inserción; el estado vigente de cada canal es el
 * último registro. Sin registro → `null` (se usa el comportamiento previo).
 */
export const CONSENT_CHANNELS = ['newsletter', 'whatsapp', 'sms'] as const
export type ConsentChannel = typeof CONSENT_CHANNELS[number]
export const CONSENT_SOURCES = ['checkout', 'cuenta', 'sitio', 'baja', 'panel', 'proveedor', 'importacion'] as const
export type ConsentSource = typeof CONSENT_SOURCES[number]

export interface ConsentRecord { channel: ConsentChannel; granted: boolean; source: ConsentSource; created_at: string }
export interface ConsentState { granted: boolean; source: ConsentSource; at: string }

export const isConsentChannel = (v: unknown): v is ConsentChannel => typeof v === 'string' && (CONSENT_CHANNELS as readonly string[]).includes(v)
export const isConsentSource = (v: unknown): v is ConsentSource => typeof v === 'string' && (CONSENT_SOURCES as readonly string[]).includes(v)

/** Correo normalizado (minúsculas, sin espacios) o null si no parece un correo. */
export function normalizeConsentEmail(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const e = v.trim().toLowerCase()
  return e.length <= 320 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null
}

/** Estado vigente por canal a partir del historial (en cualquier orden). */
export function currentConsents(rows: ConsentRecord[]): Record<ConsentChannel, ConsentState | null> {
  const out = { newsletter: null, whatsapp: null, sms: null } as Record<ConsentChannel, ConsentState | null>
  for (const r of rows) {
    if (!isConsentChannel(r.channel)) continue
    const prev = out[r.channel]
    if (!prev || r.created_at > prev.at) out[r.channel] = { granted: r.granted, source: r.source, at: r.created_at }
  }
  return out
}

/** Mapea el origen de una baja del boletín (HU-163) al origen del consentimiento. */
export function consentSourceForUnsubscribe(source: 'site' | 'provider' | 'admin'): ConsentSource {
  return source === 'provider' ? 'proveedor' : source === 'admin' ? 'panel' : 'baja'
}
