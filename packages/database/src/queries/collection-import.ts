/**
 * E23 · HU-340 · importación masiva de registros de una colección por CSV
 * (directorios grandes, normativa, eventos). La primera fila son los encabezados:
 * se reconocen por la clave del campo o por su etiqueta (sin tildes ni mayúsculas).
 * Las opciones de los `select` aceptan su valor o su etiqueta; las relaciones,
 * el slug o el título del registro relacionado; los sí/no, «sí», «x», «1», «true».
 */
import type { Db } from '../client'
import { parseCsv } from '../lib/product-import'
import { getCollection, createCollectionItem, validateItemData, type CollectionField } from './collections'

export const COLLECTION_IMPORT_MAX_ROWS = 2000

const norm = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').trim().toLowerCase().replace(/\s+/g, ' ')

export interface CollectionCsvResult {
  rows: Array<{ line: number; data: Record<string, unknown> }>
  errors: Array<{ line: number; message: string }>
  /** Encabezados que no corresponden a ningún campo (se ignoran). */
  unknown: string[]
  /** Campos obligatorios sin columna en el archivo. */
  missingRequired: string[]
}

/**
 * Convierte el CSV en datos de registros validados contra el esquema. PURA.
 * `relations[campo]` = mapa (slug o título normalizado → slug) del registro relacionado.
 */
export function parseCollectionCsv(fields: CollectionField[], text: string, relations: Record<string, Record<string, string>> = {}): CollectionCsvResult {
  // Excel en español suele exportar con «;»: se detecta por la primera línea.
  const firstLine = text.replace(/^﻿/, '').split(/\r?\n/, 1)[0] ?? ''
  const semicolon = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0)
  const table = parseCsv(text, semicolon ? ';' : ',').filter((r) => r.some((c) => c.trim() !== ''))
  const [head = [], ...body] = table
  const byHeader = new Map<string, CollectionField>()
  for (const f of fields) { byHeader.set(norm(f.key), f); byHeader.set(norm(f.label), f) }
  const columns = head.map((h) => byHeader.get(norm(h)) ?? null)
  const unknown = head.filter((h, i) => h.trim() && !columns[i])
  const missingRequired = fields.filter((f) => f.required && !columns.some((c) => c?.key === f.key)).map((f) => f.label)
  const out: CollectionCsvResult = { rows: [], errors: [], unknown, missingRequired }
  if (missingRequired.length) return out

  body.slice(0, COLLECTION_IMPORT_MAX_ROWS).forEach((cells, idx) => {
    const line = idx + 2
    const data: Record<string, unknown> = {}
    const errs: string[] = []
    columns.forEach((f, i) => {
      if (!f) return
      const raw = (cells[i] ?? '').trim()
      if (!raw) return
      if (f.type === 'select') {
        const opt = (f.options ?? []).find((o) => o.value === raw || norm(o.label) === norm(raw))
        if (!opt && (f.options ?? []).length) { errs.push(`«${f.label}»: «${raw}» no es una opción válida`); return }
        data[f.key] = opt?.value ?? raw
      } else if (f.type === 'relation') {
        const map = relations[f.key]
        const slug = map ? map[raw] ?? map[norm(raw)] : raw
        if (!slug) { errs.push(`«${f.label}»: no se encontró «${raw}»`); return }
        data[f.key] = slug
      } else if (f.type === 'boolean') {
        data[f.key] = ['si', 'sí', 'x', '1', 'true', 'yes'].includes(norm(raw))
      } else if (f.type === 'number') {
        data[f.key] = Number(raw.replace(/\s/g, '').replace(',', '.'))
      } else if (f.type === 'date') {
        // Acepta AAAA-MM-DD y DD/MM/AAAA.
        const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw)
        data[f.key] = m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : raw
      } else data[f.key] = raw
    })
    const v = validateItemData(fields, data)
    if (!v.ok) errs.push(...v.errors)
    if (errs.length) out.errors.push({ line, message: errs.join(' · ') })
    else out.rows.push({ line, data: v.value })
  })
  if (body.length > COLLECTION_IMPORT_MAX_ROWS) out.errors.push({ line: COLLECTION_IMPORT_MAX_ROWS + 2, message: `Se importan como máximo ${COLLECTION_IMPORT_MAX_ROWS} filas por archivo.` })
  return out
}

/** Mapa (slug y título normalizado → slug) de los registros de una colección relacionada. */
export async function relationLookup(db: Db, collectionKey: string): Promise<Record<string, string>> {
  const { data } = await db.from('collection_items').select('slug, title').eq('collection_key', collectionKey).limit(20000)
  const map: Record<string, string> = {}
  for (const r of (data ?? []) as Array<{ slug: string; title: string | null }>) { map[r.slug] = r.slug; if (r.title) map[norm(r.title)] = r.slug }
  return map
}

/**
 * Importa el CSV en la colección (crea registros; no actualiza existentes).
 * `maxNew` acota por el límite del plan. Devuelve creados y errores por línea.
 */
export async function importCollectionCsv(db: Db, tenantId: string, collectionKey: string, text: string, opts: { publish?: boolean; maxNew?: number | null } = {}): Promise<{ created: number; errors: Array<{ line: number; message: string }>; unknown: string[]; missingRequired: string[] }> {
  const collection = await getCollection(collectionKey, db)
  if (!collection) throw new Error('Colección no encontrada.')
  const relations: Record<string, Record<string, string>> = {}
  for (const f of collection.fields) if (f.type === 'relation' && f.relationTo) relations[f.key] = await relationLookup(db, f.relationTo).catch(() => ({}))
  const parsed = parseCollectionCsv(collection.fields, text, relations)
  const errors = [...parsed.errors]
  let created = 0
  for (const r of parsed.rows) {
    if (opts.maxNew != null && created >= opts.maxNew) { errors.push({ line: r.line, message: 'Se alcanzó el límite de registros del plan.' }); break }
    try {
      await createCollectionItem({ collection_key: collectionKey, data: r.data, status: opts.publish ? 'published' : 'draft', order_index: created, tenant_id: tenantId }, db)
      created++
    } catch (e) {
      errors.push({ line: r.line, message: e instanceof Error ? e.message : 'No se pudo crear' })
    }
  }
  return { created, errors: errors.slice(0, 200), unknown: parsed.unknown, missingRequired: parsed.missingRequired }
}
