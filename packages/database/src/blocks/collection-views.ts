/**
 * E23 · HU-340 · vistas del «Listado de colección» en el sitio: filtros por campo
 * (facetas) y calendario mensual de eventos. PURO (sin Supabase): lo usan el
 * render del servidor y el componente cliente que filtra y navega por meses.
 */

/** Registro reducido que viaja al cliente (solo lo que la vista necesita). */
export interface CollectionViewItem {
  id: number
  slug: string
  title: string | null
  image: string | null
  excerpt: string | null
  /** Fecha del registro (YYYY-MM-DD) según el campo fecha del bloque. */
  date: string | null
  /** Fecha de fin (YYYY-MM-DD) para eventos de varios días, si existe. */
  endDate: string | null
  /** Valores (texto) de los campos usados como filtro. */
  values: Record<string, string>
}

export interface CollectionFacet { key: string; label: string; options: Array<{ value: string; label: string; count: number }> }

/** Claves de filtro configuradas en el bloque («tipo, dependencia»). PURA. */
export function parseFacetKeys(raw: unknown): string[] {
  if (typeof raw !== 'string') return []
  return [...new Set(raw.split(/[,\s]+/).map((s) => s.trim()).filter((s) => /^[a-z0-9_]{1,40}$/i.test(s)))].slice(0, 4)
}

/**
 * Facetas para los campos pedidos: opciones con conteo, etiquetas de los `select`
 * y de las relaciones (`relationLabels[campo][valor]`). Campos sin valores se omiten. PURA.
 */
export function buildFacets(
  fields: Array<{ key: string; label: string; type: string; options?: Array<{ value: string; label: string }> }>,
  items: CollectionViewItem[],
  keys: string[],
  relationLabels: Record<string, Record<string, string>> = {},
): CollectionFacet[] {
  const out: CollectionFacet[] = []
  for (const key of keys) {
    const field = fields.find((f) => f.key === key)
    if (!field || !['select', 'relation', 'text', 'boolean'].includes(field.type)) continue
    const counts = new Map<string, number>()
    for (const it of items) { const v = it.values[key]; if (v) counts.set(v, (counts.get(v) ?? 0) + 1) }
    if (!counts.size) continue
    const label = (v: string) => field.type === 'select' ? field.options?.find((o) => o.value === v)?.label ?? v
      : field.type === 'relation' ? relationLabels[key]?.[v] ?? v
      : field.type === 'boolean' ? (v === 'true' ? 'Sí' : 'No') : v
    const options = [...counts].map(([value, count]) => ({ value, label: label(value), count }))
    // Los `select` conservan el orden definido; el resto, alfabético.
    if (field.type === 'select' && field.options) options.sort((a, b) => field.options!.findIndex((o) => o.value === a.value) - field.options!.findIndex((o) => o.value === b.value))
    else options.sort((a, b) => a.label.localeCompare(b.label, 'es'))
    out.push({ key, label: field.label, options })
  }
  return out
}

/** Aplica los filtros elegidos (campo → valor; vacío = todos). PURA. */
export function applyFacets(items: CollectionViewItem[], selected: Record<string, string>): CollectionViewItem[] {
  const active = Object.entries(selected).filter(([, v]) => v)
  return active.length ? items.filter((it) => active.every(([k, v]) => it.values[k] === v)) : items
}

export interface CalendarDay { date: string | null; items: CollectionViewItem[] }

const pad = (n: number) => String(n).padStart(2, '0')
const ymd = (y: number, m0: number, d: number) => `${y}-${pad(m0 + 1)}-${pad(d)}`

/**
 * Semanas (lunes a domingo) del mes `month0` (0 = enero) con los registros de cada
 * día; un evento con fecha de fin aparece en cada día de su rango dentro del mes.
 * Los días fuera del mes van como `{ date: null }`. PURA.
 */
export function monthGrid(year: number, month0: number, items: CollectionViewItem[]): CalendarDay[][] {
  const days = new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate()
  const firstDow = (new Date(Date.UTC(year, month0, 1)).getUTCDay() + 6) % 7 // lunes = 0
  const cells: CalendarDay[] = Array.from({ length: firstDow }, () => ({ date: null, items: [] }))
  for (let d = 1; d <= days; d++) {
    const date = ymd(year, month0, d)
    cells.push({ date, items: items.filter((it) => it.date && it.date <= date && (it.endDate && it.endDate >= it.date ? it.endDate : it.date) >= date) })
  }
  while (cells.length % 7) cells.push({ date: null, items: [] })
  const weeks: CalendarDay[][] = []
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7))
  return weeks
}

/** Registros del mes (por fecha de inicio o que lo atraviesan), ordenados por fecha. PURA. */
export function itemsInMonth(year: number, month0: number, items: CollectionViewItem[]): CollectionViewItem[] {
  const from = ymd(year, month0, 1)
  const to = ymd(year, month0, new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate())
  return items.filter((it) => it.date && it.date <= to && (it.endDate && it.endDate >= it.date ? it.endDate : it.date) >= from)
    .sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''))
}
