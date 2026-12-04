/**
 * HU-378 · Publicación programada de páginas.
 *
 * Una página se ve en el sitio cuando está publicada (`enabled`) y la hora actual
 * cae dentro de su ventana: `publish_at` (desde, opcional) y `unpublish_at`
 * (hasta, opcional, exclusivo). La ventana se evalúa al leer, sin cron: el
 * storefront de páginas es dinámico, así que el cambio es exacto al minuto.
 *
 * Sin la migración e17/97 las columnas no existen → `undefined` = sin ventana
 * (cero regresión).
 */

export interface SchedulablePage {
  enabled?: boolean | null
  publish_at?: string | null
  unpublish_at?: string | null
}

export type PageScheduleState = 'draft' | 'scheduled' | 'live' | 'expired'

function ts(v: string | null | undefined): number | null {
  if (!v) return null
  const n = Date.parse(v)
  return Number.isFinite(n) ? n : null
}

/** Estado de la página respecto a su ventana de publicación. */
export function pageScheduleState(page: SchedulablePage, now: Date = new Date()): PageScheduleState {
  if (page.enabled === false) return 'draft'
  const t = now.getTime()
  const from = ts(page.publish_at)
  const until = ts(page.unpublish_at)
  if (from !== null && t < from) return 'scheduled'
  if (until !== null && t >= until) return 'expired'
  return 'live'
}

/** `true` si la página debe verse en el sitio público ahora. */
export function isPageLive(page: SchedulablePage, now: Date = new Date()): boolean {
  return pageScheduleState(page, now) === 'live'
}

export type ScheduleInput = { publish_at?: unknown; unpublish_at?: unknown }
export type ScheduleResult =
  | { ok: true; value: { publish_at?: string | null; unpublish_at?: string | null } }
  | { ok: false; error: 'invalid_date' | 'end_before_start' }

/**
 * Normaliza y valida la ventana que llega del panel. Acepta ISO o vacío/null
 * (= quitar el límite). Solo devuelve las claves presentes en la entrada.
 * `current` es la ventana guardada, para validar el orden cuando se edita una sola punta.
 */
export function normalizeSchedule(input: ScheduleInput, current: SchedulablePage = {}): ScheduleResult {
  const value: { publish_at?: string | null; unpublish_at?: string | null } = {}
  for (const key of ['publish_at', 'unpublish_at'] as const) {
    if (!(key in input)) continue
    const raw = input[key]
    if (raw === null || raw === undefined || raw === '') { value[key] = null; continue }
    if (typeof raw !== 'string') return { ok: false, error: 'invalid_date' }
    const n = Date.parse(raw)
    if (!Number.isFinite(n)) return { ok: false, error: 'invalid_date' }
    value[key] = new Date(n).toISOString()
  }
  const from = ts('publish_at' in value ? value.publish_at : current.publish_at)
  const until = ts('unpublish_at' in value ? value.unpublish_at : current.unpublish_at)
  if (from !== null && until !== null && until <= from) return { ok: false, error: 'end_before_start' }
  return { ok: true, value }
}
