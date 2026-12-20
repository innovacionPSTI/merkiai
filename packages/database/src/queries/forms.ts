/**
 * E21 · HU-320/321 · Formularios del Constructor y su bandeja de envíos (leads).
 *
 * La DEFINICIÓN vive en el bloque `form` (page_sections) y sus ítems
 * `form_field` (section_items): viaja con plantillas, presets y paquetes de página.
 * El ENVÍO se valida SIEMPRE en el servidor contra esa definición (nunca se
 * confía en lo que manda el navegador): tipos, obligatorios, opciones válidas y
 * longitudes; lo que no está definido se descarta.
 */
import { createSectionItem, type CreateSectionItemInput } from './content'
import type { Db } from '../client'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>

export type FormFieldType = 'text' | 'email' | 'tel' | 'textarea' | 'number' | 'select' | 'checkbox' | 'date'
const FIELD_TYPES: FormFieldType[] = ['text', 'email', 'tel', 'textarea', 'number', 'select', 'checkbox', 'date']

export interface FormFieldDef {
  id: number
  /** Nombre del campo en el envío (`f<id>`). */
  name: string
  label: string
  help: string | null
  type: FormFieldType
  required: boolean
  placeholder: string | null
  options: string[]
}

export interface SubmissionEntry { label: string; value: string }
export type FormStatus = 'new' | 'read' | 'archived'

export interface FormSubmission {
  id: number
  sectionId: number | null
  pageKey: string | null
  formName: string | null
  data: SubmissionEntry[]
  email: string | null
  utm: Record<string, string>
  status: FormStatus
  createdAt: string
}

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/
const MAX_LEN: Record<FormFieldType, number> = { text: 200, email: 254, tel: 30, textarea: 5000, number: 30, select: 200, checkbox: 5, date: 10 }
const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content']

// ── Puras ─────────────────────────────────────────────────────────────────────

/** Campos del formulario a partir de los ítems del bloque (en orden, solo activos). PURO. */
export function formFieldsFromItems(items: Row[]): FormFieldDef[] {
  return [...items]
    .filter((i) => i.enabled !== false && i.item_type === 'form_field' && String(i.title ?? '').trim())
    .sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0))
    .map((i) => {
      const m = (i.metadata ?? {}) as Row
      const type = (FIELD_TYPES as string[]).includes(m.field_type) ? (m.field_type as FormFieldType) : 'text'
      const options = typeof m.options === 'string' ? m.options.split('\n').map((o: string) => o.trim()).filter(Boolean).slice(0, 50) : []
      return {
        id: Number(i.id), name: `f${i.id}`, label: String(i.title).trim(), help: i.description ?? null, type,
        required: m.required === true || m.required === 'true', placeholder: m.placeholder ?? null, options,
      }
    })
}

/** Valida un envío contra la definición. Devuelve los valores limpios o errores por campo. PURO. */
export function validateSubmission(fields: FormFieldDef[], input: Record<string, unknown>):
  { ok: true; entries: SubmissionEntry[]; email: string | null } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {}
  const entries: SubmissionEntry[] = []
  let email: string | null = null
  for (const f of fields) {
    const raw = input[f.name]
    let v = f.type === 'checkbox' ? (raw === true || raw === 'true' || raw === 'on' ? 'Sí' : '') : typeof raw === 'string' ? raw.trim() : raw == null ? '' : String(raw).trim()
    if (!v) {
      if (f.required) errors[f.name] = 'Este campo es obligatorio.'
      if (f.type === 'checkbox' && !f.required) entries.push({ label: f.label, value: 'No' })
      continue
    }
    if (v.length > MAX_LEN[f.type]) { errors[f.name] = 'El valor es demasiado largo.'; continue }
    if (f.type === 'email') {
      v = v.toLowerCase()
      if (!EMAIL_RE.test(v)) { errors[f.name] = 'Escribe un correo válido.'; continue }
      email ??= v
    }
    if (f.type === 'tel' && !/^[+\d][\d\s().-]{5,}$/.test(v)) { errors[f.name] = 'Escribe un teléfono válido.'; continue }
    if (f.type === 'number' && !Number.isFinite(Number(v))) { errors[f.name] = 'Escribe un número.'; continue }
    if (f.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(v)) { errors[f.name] = 'Escribe una fecha válida.'; continue }
    if (f.type === 'select' && !f.options.includes(v)) { errors[f.name] = 'Elige una opción de la lista.'; continue }
    entries.push({ label: f.label, value: v })
  }
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, entries, email }
}

/** Atribución de campaña desde los parámetros de la URL de origen. PURO. */
export function pickUtm(params: Record<string, unknown> | null | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  for (const k of UTM_KEYS) {
    const v = params?.[k]
    if (typeof v === 'string' && v.trim()) out[k] = v.trim().slice(0, 120)
  }
  return out
}

/** CSV de envíos (columnas = unión de etiquetas, en orden de aparición). PURO. */
export function submissionsToCsv(rows: FormSubmission[]): string {
  const labels: string[] = []
  for (const r of rows) for (const e of r.data) if (!labels.includes(e.label)) labels.push(e.label)
  const esc = (s: string) => (/[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
  const neutralize = (s: string) => (/^[=+\-@\t\r]/.test(s) ? `'${s}` : s) // evita fórmulas en Excel
  const head = ['Fecha', 'Formulario', 'Página', 'Estado', ...labels, 'utm_source', 'utm_medium', 'utm_campaign']
  const lines = rows.map((r) => {
    const byLabel = new Map(r.data.map((e) => [e.label, e.value]))
    return [r.createdAt, r.formName ?? '', r.pageKey ?? '', r.status, ...labels.map((l) => byLabel.get(l) ?? ''), r.utm.utm_source ?? '', r.utm.utm_medium ?? '', r.utm.utm_campaign ?? '']
      .map((c) => esc(neutralize(String(c)))).join(',')
  })
  return [head.map(esc).join(','), ...lines].join('\n')
}

function toModel(r: Row): FormSubmission {
  return {
    id: r.id, sectionId: r.section_id ?? null, pageKey: r.page_key ?? null, formName: r.form_name ?? null,
    data: Array.isArray(r.data) ? r.data : [], email: r.email ?? null, utm: r.utm ?? {}, status: r.status, createdAt: r.created_at,
  }
}

/** Campos con los que nace un bloque de formulario nuevo (editables luego). */
export const DEFAULT_FORM_FIELDS: Array<{ title: string; metadata: Record<string, unknown> }> = [
  { title: 'Nombre', metadata: { field_type: 'text', required: true } },
  { title: 'Correo', metadata: { field_type: 'email', required: true } },
  { title: 'Teléfono', metadata: { field_type: 'tel', required: false } },
  { title: 'Mensaje', metadata: { field_type: 'textarea', required: true } },
]

// ── Datos ─────────────────────────────────────────────────────────────────────

/** Siembra los campos por defecto en un bloque de formulario recién creado (si está vacío). */
export async function seedDefaultFormFields(db: Db, tenantId: string, sectionId: number): Promise<number> {
  const { count } = await t(db).from('section_items').select('id', { count: 'exact', head: true }).eq('section_id', sectionId)
  if ((count ?? 0) > 0) return 0
  // HU-197 · los ítems de bloque los escribe el dominio de contenido.
  for (const [i, f] of DEFAULT_FORM_FIELDS.entries()) {
    await createSectionItem({ tenant_id: tenantId, section_id: sectionId, item_type: 'form_field', title: f.title, metadata: f.metadata, order_index: i, enabled: true } as unknown as CreateSectionItemInput, db)
  }
  return DEFAULT_FORM_FIELDS.length
}

/** Bloque de formulario publicado (con sus campos) por id de sección. */
export async function getPublishedForm(db: Db, sectionId: number): Promise<{ section: Row; fields: FormFieldDef[] } | null> {
  const { data: section } = await t(db).from('page_sections').select('id, page_key, section_type, enabled, title, settings')
    .eq('id', sectionId).maybeSingle()
  if (!section || section.section_type !== 'form' || section.enabled === false) return null
  const { data: items } = await t(db).from('section_items').select('id, item_type, title, description, metadata, order_index, enabled').eq('section_id', sectionId)
  return { section, fields: formFieldsFromItems((items ?? []) as Row[]) }
}

export async function saveFormSubmission(db: Db, tenantId: string, input: {
  sectionId: number; pageKey: string | null; formName: string | null; entries: SubmissionEntry[]; email: string | null; utm: Record<string, string>
}): Promise<number> {
  const { data, error } = await t(db).from('form_submissions').insert({
    tenant_id: tenantId, section_id: input.sectionId, page_key: input.pageKey, form_name: input.formName,
    data: input.entries, email: input.email, utm: input.utm,
  }).select('id').single()
  if (error) throw error
  return data.id as number
}

export async function listFormSubmissions(db: Db, opts: { status?: FormStatus | 'all'; formName?: string; limit?: number; offset?: number } = {}):
  Promise<{ rows: FormSubmission[]; total: number; supported: boolean }> {
  let q = t(db).from('form_submissions').select('*', { count: 'exact' }).order('created_at', { ascending: false })
  if (opts.status && opts.status !== 'all') q = q.eq('status', opts.status)
  else q = q.neq('status', 'archived')
  if (opts.formName) q = q.eq('form_name', opts.formName)
  const limit = Math.min(500, opts.limit ?? 50), offset = opts.offset ?? 0
  const { data, count, error } = await q.range(offset, offset + limit - 1)
  if (error) return { rows: [], total: 0, supported: false }
  return { rows: ((data ?? []) as Row[]).map(toModel), total: count ?? 0, supported: true }
}

export async function listFormNames(db: Db): Promise<string[]> {
  const { data, error } = await t(db).from('form_submissions').select('form_name').limit(5000)
  if (error) return []
  return [...new Set(((data ?? []) as Row[]).map((r) => r.form_name).filter(Boolean) as string[])].sort()
}

export async function setFormSubmissionStatus(db: Db, ids: number[], status: FormStatus): Promise<void> {
  if (!ids.length) return
  const { error } = await t(db).from('form_submissions').update({ status, updated_at: new Date().toISOString() }).in('id', ids)
  if (error) throw error
}

export async function countNewFormSubmissions(db: Db): Promise<number> {
  const { count, error } = await t(db).from('form_submissions').select('id', { count: 'exact', head: true }).eq('status', 'new')
  return error ? 0 : count ?? 0
}
