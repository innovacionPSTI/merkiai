/**
 * E22 · HU-331 · Atribución de campañas (primer toque). PURO y sin dependencias
 * de servidor: lo usan tanto las APIs como el navegador (AttributionCapture).
 */

export const UTM_COOKIE = 'mk_utm'
export const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'] as const
export type Utm = Partial<Record<(typeof UTM_KEYS)[number] | 'landing' | 'ts', string>>

/** UTM de los parámetros de una URL (null si no hay campaña). PURO. */
export function utmFromSearch(search: string, landing?: string, now = new Date()): Utm | null {
  const sp = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  const out: Utm = {}
  for (const k of UTM_KEYS) {
    const v = sp.get(k)?.trim()
    if (v) out[k] = v.slice(0, 120)
  }
  if (!out.utm_source && !out.utm_campaign) {
    // gclid/fbclid sin UTM → fuente inferida.
    if (sp.get('gclid')) out.utm_source = 'google', out.utm_medium = 'cpc'
    else if (sp.get('fbclid')) out.utm_source = 'facebook', out.utm_medium = 'social'
    else return null
  }
  if (landing) out.landing = landing.slice(0, 200)
  out.ts = now.toISOString()
  return out
}

export function parseUtmCookie(raw: string | null | undefined): Utm | null {
  if (!raw) return null
  try {
    const o = JSON.parse(decodeURIComponent(raw)) as Record<string, unknown>
    const out: Utm = {}
    for (const k of [...UTM_KEYS, 'landing', 'ts'] as const) if (typeof o[k] === 'string') out[k] = (o[k] as string).slice(0, 200)
    return out.utm_source || out.utm_campaign ? out : null
  } catch { return null }
}

/** Atribución a guardar: la explícita de la petición o, si no, el primer toque. PURO. */
export function resolveAttribution(explicit: Record<string, string> | null | undefined, cookie: Utm | null): Record<string, string> {
  if (explicit && (explicit.utm_source || explicit.utm_campaign)) return explicit
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(cookie ?? {})) if (v) out[k] = v
  return out
}

