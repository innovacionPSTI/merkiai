/**
 * E25 · HU-492 · Idioma de la caja. Frases con clave = texto en español (igual que
 * el panel, `@merkiai/i18n` · `PHRASES`). El idioma sale del equipo (Ajustes) o,
 * si no se eligió, del idioma por defecto de la tienda que trae la réplica.
 * Cambiar el idioma recarga la app (la venta en curso no se pierde: vive en la cola).
 */
import { translatePhrase, phraseKey, formatMessage, baseLanguage, POS_PHRASES, type MessageValues } from '@merkiai/i18n'

let current = 'es'

export function setLocale(locale: string | null | undefined): void {
  current = (locale || 'es').trim() || 'es'
  if (typeof document !== 'undefined') document.documentElement.lang = current
}
export const getLocale = () => current

/** Traduce una frase de la caja (español: tal cual). */
export function tx(text: string, values?: MessageValues): string {
  // Primero el diccionario de la caja (contexto de venta), luego el general.
  const own = POS_PHRASES[baseLanguage(current)]?.[phraseKey(text)]
  if (own === undefined) return translatePhrase(text, current, values)
  if (!values) return own
  try { return formatMessage(own, values, current) } catch { return own }
}

/** Fecha y hora en el idioma de la caja. */
export const fmtDateTime = (d: string | number | Date) => new Date(d).toLocaleString(current)
export const fmtTime = (d: string | number | Date) => new Date(d).toLocaleTimeString(current)

/** Idiomas que la caja ofrece (con diccionario de frases). */
export const POS_LOCALES: Array<[string, string]> = [['es', 'Español'], ['en', 'English']]
