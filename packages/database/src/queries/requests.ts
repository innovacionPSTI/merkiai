/**
 * E21 · HU-322 · Motor de trámites / solicitudes configurable.
 *
 * Un TIPO de trámite (request_types) define: estados (con etiqueta, si es final y
 * si se avisa al solicitante), transiciones válidas, el formulario público (los
 * mismos tipos de campo que el bloque de formulario + `file`) y, opcionalmente,
 * el estado que emite certificado (HU-323).
 * Una SOLICITUD (requests) recorre esos estados; cada cambio deja evento en el
 * historial (visible para el solicitante o interno) y se audita. El solicitante
 * sigue su trámite con número + token, sin necesidad de cuenta.
 */
import { randomBytes } from 'node:crypto'
import type { Db } from '../client'
import { validateSubmission, type FormFieldDef, type FormFieldType, type SubmissionEntry } from './forms'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>

export type RequestFieldType = FormFieldType | 'file'
export interface RequestState { key: string; label: string; terminal?: boolean; notify?: boolean }
export interface RequestFieldDef { id: string; label: string; type: RequestFieldType; required?: boolean; help?: string | null; options?: string[] }

export interface RequestType {
  id: number
  key: string
  name: string
  description: string | null
  states: RequestState[]
  transitions: Record<string, string[]>
  initialState: string
  fields: RequestFieldDef[]
  certificateState: string | null
  /** HU-323 · título/texto/firmante del certificado. */
  certificateTemplate?: CertificateTemplate
  active: boolean
}

export interface CertificateTemplate { title?: string; body?: string; signerName?: string; signerRole?: string }

export interface RequestEvent { id: number; fromStatus: string | null; toStatus: string | null; comment: string | null; visible: boolean; actorEmail: string | null; createdAt: string }
export interface RequestAttachmentMeta { id: number; fieldLabel: string | null; fileName: string; contentType: string; sizeBytes: number; uploadedBy: string; createdAt: string }
export interface RequestRecord {
  id: number; typeId: number; number: string; status: string; applicantName: string | null; applicantEmail: string | null
  data: SubmissionEntry[]; utm: Record<string, string>; createdAt: string; updatedAt: string
}

/** Límite por petición de las funciones serverless (Vercel ~4.5 MB): 4 MB en total. */
export const MAX_ATTACHMENT_BYTES = 4 * 1024 * 1024
export const MAX_ATTACHMENTS = 5
export const ALLOWED_ATTACHMENT_TYPES: Record<string, string> = {
  'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
}

// ── Plantillas de arranque ────────────────────────────────────────────────────

/** Tipos listos para crear con un clic (editables después). */
export const REQUEST_TEMPLATES: Array<Omit<RequestType, 'id' | 'active'>> = [
  {
    key: 'certificacion', name: 'Certificación por experiencia', description: 'Envía tu hoja de vida y soportes para evaluar tu certificación.',
    states: [
      { key: 'pendiente', label: 'Recibida', notify: true },
      { key: 'en_revision', label: 'En revisión', notify: true },
      { key: 'requiere_info', label: 'Requiere información', notify: true },
      { key: 'aprobada', label: 'Aprobada', terminal: true, notify: true },
      { key: 'rechazada', label: 'No aprobada', terminal: true, notify: true },
    ],
    transitions: { pendiente: ['en_revision', 'rechazada'], en_revision: ['requiere_info', 'aprobada', 'rechazada'], requiere_info: ['en_revision', 'rechazada'] },
    initialState: 'pendiente',
    fields: [
      { id: 'nombre', label: 'Nombre completo', type: 'text', required: true },
      { id: 'documento', label: 'Documento de identidad', type: 'text', required: true },
      { id: 'correo', label: 'Correo', type: 'email', required: true },
      { id: 'telefono', label: 'Teléfono', type: 'tel' },
      { id: 'cv', label: 'Hoja de vida (PDF)', type: 'file', required: true },
      { id: 'soportes', label: 'Soportes de experiencia', type: 'file' },
    ],
    certificateState: 'aprobada',
  },
  {
    key: 'solicitud', name: 'Solicitud general', description: 'Peticiones, quejas, reclamos o solicitudes.',
    states: [
      { key: 'pendiente', label: 'Recibida', notify: true },
      { key: 'en_proceso', label: 'En proceso', notify: true },
      { key: 'resuelta', label: 'Resuelta', terminal: true, notify: true },
      { key: 'cerrada', label: 'Cerrada sin respuesta', terminal: true },
    ],
    transitions: { pendiente: ['en_proceso', 'resuelta', 'cerrada'], en_proceso: ['resuelta', 'cerrada'] },
    initialState: 'pendiente',
    fields: [
      { id: 'nombre', label: 'Nombre', type: 'text', required: true },
      { id: 'correo', label: 'Correo', type: 'email', required: true },
      { id: 'tipo', label: 'Tipo', type: 'select', required: true, options: ['Petición', 'Queja', 'Reclamo', 'Sugerencia'] },
      { id: 'detalle', label: 'Detalle', type: 'textarea', required: true },
      { id: 'adjunto', label: 'Adjunto (opcional)', type: 'file' },
    ],
    certificateState: null,
  },
]

// ── Puras ─────────────────────────────────────────────────────────────────────

const KEY_RE = /^[a-z0-9][a-z0-9_-]{1,39}$/
const FIELD_TYPES: RequestFieldType[] = ['text', 'email', 'tel', 'textarea', 'number', 'select', 'checkbox', 'date', 'file']

export function slugKey(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40)
}

/** Valida y normaliza la definición de un tipo de trámite. PURO. */
export function normalizeRequestType(input: Partial<RequestType>): { ok: true; value: Omit<RequestType, 'id'> } | { ok: false; error: string } {
  const name = String(input.name ?? '').trim()
  if (!name) return { ok: false, error: 'El nombre es obligatorio.' }
  const key = String(input.key ?? '').trim() || slugKey(name)
  if (!KEY_RE.test(key)) return { ok: false, error: 'La clave solo admite minúsculas, números, guion y guion bajo.' }
  const states = (input.states ?? []).map((s) => ({ key: slugKey(String(s.key || s.label || '')), label: String(s.label ?? '').trim(), terminal: !!s.terminal, notify: !!s.notify }))
    .filter((s) => s.key && s.label)
  if (states.length < 2) return { ok: false, error: 'Define al menos dos estados.' }
  const keys = new Set(states.map((s) => s.key))
  if (keys.size !== states.length) return { ok: false, error: 'Hay estados repetidos.' }
  const initialState = String(input.initialState ?? states[0].key)
  if (!keys.has(initialState)) return { ok: false, error: 'El estado inicial no existe.' }
  const transitions: Record<string, string[]> = {}
  for (const [from, tos] of Object.entries(input.transitions ?? {})) {
    if (!keys.has(from)) continue
    const valid = [...new Set((tos ?? []).filter((to) => keys.has(to) && to !== from))]
    if (valid.length) transitions[from] = valid
  }
  const fields: RequestFieldDef[] = (input.fields ?? []).map((f, i) => ({
    id: slugKey(String(f.id || f.label || `campo_${i + 1}`)) || `campo_${i + 1}`,
    label: String(f.label ?? '').trim(),
    type: (FIELD_TYPES as string[]).includes(String(f.type)) ? (f.type as RequestFieldType) : 'text',
    required: !!f.required,
    help: f.help ? String(f.help).slice(0, 300) : null,
    options: Array.isArray(f.options) ? f.options.map((o) => String(o).trim()).filter(Boolean).slice(0, 50) : [],
  })).filter((f) => f.label)
  if (!fields.length) return { ok: false, error: 'Agrega al menos un campo al formulario.' }
  if (new Set(fields.map((f) => f.id)).size !== fields.length) return { ok: false, error: 'Hay campos con la misma clave.' }
  if (!fields.some((f) => f.type === 'email')) return { ok: false, error: 'Incluye un campo de correo para avisar al solicitante.' }
  const certificateState = input.certificateState && keys.has(input.certificateState) ? input.certificateState : null
  return {
    ok: true,
    value: { key, name: name.slice(0, 120), description: input.description ? String(input.description).slice(0, 1000) : null, states, transitions, initialState, fields, certificateState, active: input.active !== false },
  }
}

/** ¿Se permite pasar de `from` a `to`? PURO. */
export function canTransition(type: Pick<RequestType, 'transitions' | 'states'>, from: string, to: string): boolean {
  return (type.transitions[from] ?? []).includes(to) && type.states.some((s) => s.key === to)
}

export function stateOf(type: Pick<RequestType, 'states'>, key: string): RequestState | undefined {
  return type.states.find((s) => s.key === key)
}

/** Valida los campos (no archivo) reutilizando las reglas del bloque de formulario. PURO. */
export function validateRequestValues(fields: RequestFieldDef[], values: Record<string, unknown>) {
  const defs: FormFieldDef[] = fields.filter((f) => f.type !== 'file').map((f) => ({
    id: 0, name: f.id, label: f.label, help: f.help ?? null, type: f.type as FormFieldType, required: !!f.required, placeholder: null, options: f.options ?? [],
  }))
  return validateSubmission(defs, values)
}

export interface IncomingFile { fieldId: string; name: string; type: string; size: number }

/** Valida los archivos contra los campos `file` (tipo, tamaño, obligatorios, cantidad). PURO. */
export function validateRequestFiles(fields: RequestFieldDef[], files: IncomingFile[]): Record<string, string> {
  const errors: Record<string, string> = {}
  if (files.length > MAX_ATTACHMENTS) errors._files = `Máximo ${MAX_ATTACHMENTS} archivos.`
  const fileFields = fields.filter((f) => f.type === 'file')
  for (const f of fileFields) {
    const mine = files.filter((x) => x.fieldId === f.id)
    if (f.required && !mine.length) { errors[f.id] = 'Adjunta este archivo.'; continue }
    for (const x of mine) {
      if (!ALLOWED_ATTACHMENT_TYPES[x.type]) errors[f.id] = 'Formato no permitido (PDF, JPG, PNG, WEBP o DOCX).'
      else if (x.size <= 0 || x.size > MAX_ATTACHMENT_BYTES) errors[f.id] = 'Cada archivo debe pesar máximo 4 MB.'
    }
  }
  if (files.some((x) => !fileFields.some((f) => f.id === x.fieldId))) errors._files = 'Archivo no esperado.'
  else if (files.reduce((n, x) => n + x.size, 0) > MAX_ATTACHMENT_BYTES) errors._files = 'Los archivos deben sumar máximo 4 MB.'
  return errors
}

/** Número público legible y no secuencial: SOL-261129-7K3Q. PURO (salvo azar). */
export function newRequestNumber(now = new Date(), rand = randomBytes(3)): string {
  const d = now.toISOString().slice(2, 10).replace(/-/g, '')
  const code = rand.toString('base64').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 4).padEnd(4, 'X')
  return `SOL-${d}-${code}`
}

function sanitizeTemplate(t: CertificateTemplate): CertificateTemplate {
  const s = (v: unknown, n: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : undefined)
  return { title: s(t.title, 160), body: s(t.body, 1200), signerName: s(t.signerName, 120), signerRole: s(t.signerRole, 120) }
}

function typeModel(r: Row): RequestType {
  return {
    id: r.id, key: r.key, name: r.name, description: r.description ?? null, states: r.states ?? [], transitions: r.transitions ?? {},
    initialState: r.initial_state, fields: r.fields ?? [], certificateState: r.certificate_state ?? null,
    certificateTemplate: r.certificate_template ?? {}, active: r.active !== false,
  }
}
function requestModel(r: Row): RequestRecord {
  return {
    id: r.id, typeId: r.type_id, number: r.number, status: r.status, applicantName: r.applicant_name ?? null, applicantEmail: r.applicant_email ?? null,
    data: Array.isArray(r.data) ? r.data : [], utm: r.utm ?? {}, createdAt: r.created_at, updatedAt: r.updated_at,
  }
}
function toHex(bytes: Uint8Array): string { return '\\x' + Buffer.from(bytes).toString('hex') }
function fromBytea(v: unknown): Buffer {
  if (typeof v === 'string') return v.startsWith('\\x') ? Buffer.from(v.slice(2), 'hex') : Buffer.from(v, 'base64')
  return Buffer.from((v as Uint8Array) ?? [])
}

// ── Datos: tipos ──────────────────────────────────────────────────────────────

export async function listRequestTypes(db: Db, opts: { activeOnly?: boolean } = {}): Promise<{ types: RequestType[]; supported: boolean }> {
  let q = t(db).from('request_types').select('*').order('name')
  if (opts.activeOnly) q = q.eq('active', true)
  const { data, error } = await q
  return error ? { types: [], supported: false } : { types: ((data ?? []) as Row[]).map(typeModel), supported: true }
}

export async function getRequestType(db: Db, by: { id?: number; key?: string }): Promise<RequestType | null> {
  let q = t(db).from('request_types').select('*')
  q = by.id ? q.eq('id', by.id) : q.eq('key', by.key)
  const { data } = await q.maybeSingle()
  return data ? typeModel(data) : null
}

export async function saveRequestType(db: Db, tenantId: string, input: Partial<RequestType> & { id?: number }): Promise<{ ok: true; type: RequestType } | { ok: false; error: string }> {
  const n = normalizeRequestType(input)
  if ('error' in n) return { ok: false, error: n.error }
  const v = n.value
  const row = {
    tenant_id: tenantId, key: v.key, name: v.name, description: v.description, states: v.states, transitions: v.transitions,
    initial_state: v.initialState, fields: v.fields, certificate_state: v.certificateState, active: v.active, updated_at: new Date().toISOString(),
    ...(input.certificateTemplate ? { certificate_template: sanitizeTemplate(input.certificateTemplate) } : {}),
  }
  const q = input.id ? t(db).from('request_types').update(row).eq('id', input.id) : t(db).from('request_types').insert(row)
  const { data, error } = await q.select('*').single()
  if (error) return { ok: false, error: /duplicate|unique/i.test(error.message) ? 'Ya existe un trámite con esa clave.' : error.message }
  return { ok: true, type: typeModel(data) }
}

// ── Datos: solicitudes ────────────────────────────────────────────────────────

export interface NewRequestInput {
  entries: SubmissionEntry[]
  email: string | null
  name: string | null
  utm?: Record<string, string>
  files?: Array<{ fieldId: string; fieldLabel: string; name: string; type: string; bytes: Uint8Array }>
}

/** Crea la solicitud en el estado inicial, con sus adjuntos y el primer evento. */
export async function createRequest(db: Db, tenantId: string, type: RequestType, input: NewRequestInput):
  Promise<{ id: number; number: string; token: string }> {
  const token = randomBytes(18).toString('base64url')
  let inserted: Row | null = null
  for (let i = 0; i < 3 && !inserted; i++) {
    const { data, error } = await t(db).from('requests').insert({
      tenant_id: tenantId, type_id: type.id, number: newRequestNumber(), status: type.initialState,
      applicant_name: input.name, applicant_email: input.email, data: input.entries, access_token: token, utm: input.utm ?? {},
    }).select('id, number').single()
    if (!error) inserted = data
    else if (!/duplicate|unique/i.test(error.message)) throw error
  }
  if (!inserted) throw new Error('No se pudo asignar un número a la solicitud')
  for (const f of input.files ?? []) {
    const { error } = await t(db).from('request_attachments').insert({
      tenant_id: tenantId, request_id: inserted.id, field_label: f.fieldLabel, file_name: f.name.slice(0, 200),
      content_type: f.type, size_bytes: f.bytes.byteLength, content: toHex(f.bytes), uploaded_by: 'applicant',
    })
    if (error) throw error
  }
  await t(db).from('request_events').insert({ tenant_id: tenantId, request_id: inserted.id, from_status: null, to_status: type.initialState, comment: null, visible: true, actor_email: null })
  return { id: inserted.id, number: inserted.number, token }
}

export async function listRequests(db: Db, opts: { typeId?: number; status?: string; q?: string; limit?: number; offset?: number } = {}):
  Promise<{ rows: RequestRecord[]; total: number }> {
  let q = t(db).from('requests').select('id, type_id, number, status, applicant_name, applicant_email, data, utm, created_at, updated_at', { count: 'exact' })
    .order('created_at', { ascending: false })
  if (opts.typeId) q = q.eq('type_id', opts.typeId)
  if (opts.status) q = q.eq('status', opts.status)
  const term = (opts.q ?? '').replace(/[%,()]/g, '').trim()
  if (term) q = q.or(`number.ilike.%${term}%,applicant_email.ilike.%${term}%,applicant_name.ilike.%${term}%`)
  const limit = Math.min(200, opts.limit ?? 50), offset = opts.offset ?? 0
  const { data, count, error } = await q.range(offset, offset + limit - 1)
  if (error) return { rows: [], total: 0 }
  return { rows: ((data ?? []) as Row[]).map(requestModel), total: count ?? 0 }
}

export async function getRequestDetail(db: Db, id: number): Promise<{ request: RequestRecord; type: RequestType | null; events: RequestEvent[]; attachments: RequestAttachmentMeta[] } | null> {
  const { data } = await t(db).from('requests').select('*').eq('id', id).maybeSingle()
  if (!data) return null
  const [type, ev, att] = await Promise.all([
    getRequestType(db, { id: data.type_id }),
    t(db).from('request_events').select('*').eq('request_id', id).order('created_at'),
    t(db).from('request_attachments').select('id, field_label, file_name, content_type, size_bytes, uploaded_by, created_at').eq('request_id', id).order('created_at'),
  ])
  return {
    request: requestModel(data), type,
    events: ((ev.data ?? []) as Row[]).map((e) => ({ id: e.id, fromStatus: e.from_status, toStatus: e.to_status, comment: e.comment, visible: e.visible, actorEmail: e.actor_email, createdAt: e.created_at })),
    attachments: ((att.data ?? []) as Row[]).map((a) => ({ id: a.id, fieldLabel: a.field_label, fileName: a.file_name, contentType: a.content_type, sizeBytes: a.size_bytes, uploadedBy: a.uploaded_by, createdAt: a.created_at })),
  }
}

export async function getRequestAttachment(db: Db, requestId: number, attachmentId: number): Promise<{ fileName: string; contentType: string; content: Buffer } | null> {
  const { data } = await t(db).from('request_attachments').select('file_name, content_type, content').eq('id', attachmentId).eq('request_id', requestId).maybeSingle()
  return data ? { fileName: data.file_name, contentType: data.content_type, content: fromBytea(data.content) } : null
}

/**
 * Cambia el estado (si la transición es válida) o deja un comentario. Devuelve
 * lo necesario para avisar al solicitante y auditar.
 */
export async function changeRequestStatus(db: Db, tenantId: string, id: number, input: { to?: string | null; comment?: string | null; visible?: boolean; actor?: string | null }):
  Promise<{ ok: true; request: RequestRecord; type: RequestType; changed: boolean; notify: boolean } | { ok: false; error: string; status: number }> {
  const detail = await getRequestDetail(db, id)
  if (!detail || !detail.type) return { ok: false, error: 'Solicitud no encontrada', status: 404 }
  const { request, type } = detail
  const to = input.to?.trim() || null
  const comment = input.comment?.trim().slice(0, 4000) || null
  if (!to && !comment) return { ok: false, error: 'Indica un nuevo estado o un comentario.', status: 400 }
  if (to && !canTransition(type, request.status, to)) return { ok: false, error: 'Ese cambio de estado no está permitido para este trámite.', status: 409 }
  const visible = input.visible !== false
  const now = new Date().toISOString()
  if (to) {
    const { error } = await t(db).from('requests').update({ status: to, updated_at: now }).eq('id', id).eq('status', request.status)
    if (error) return { ok: false, error: error.message, status: 500 }
  }
  await t(db).from('request_events').insert({ tenant_id: tenantId, request_id: id, from_status: to ? request.status : null, to_status: to, comment, visible, actor_email: input.actor ?? null })
  const notify = visible && (to ? stateOf(type, to)?.notify === true : !!comment)
  return { ok: true, request: { ...request, status: to ?? request.status, updatedAt: now }, type, changed: !!to, notify }
}

/** Vista del solicitante (número + token): estado y eventos visibles. */
export async function getRequestForApplicant(db: Db, number: string, token: string): Promise<{ id: number; number: string; typeName: string; statusLabel: string; terminal: boolean; createdAt: string; certificateCode: string | null; events: Array<{ label: string | null; comment: string | null; createdAt: string }> } | null> {
  if (!/^SOL-\d{6}-[A-Z0-9]{4}$/.test(number) || !/^[A-Za-z0-9_-]{16,64}$/.test(token)) return null
  const { data } = await t(db).from('requests').select('id, type_id, number, status, access_token, created_at').eq('number', number).maybeSingle()
  if (!data || data.access_token !== token) return null
  const type = await getRequestType(db, { id: data.type_id })
  const { data: ev } = await t(db).from('request_events').select('to_status, comment, created_at').eq('request_id', data.id).eq('visible', true).order('created_at')
  const st = type ? stateOf(type, data.status) : undefined
  // HU-323 · certificado vigente del trámite (si la tabla existe).
  const { data: cert } = await t(db).from('certificates').select('code').eq('request_id', data.id).is('revoked_at', null).maybeSingle()
  return {
    id: data.id, certificateCode: cert?.code ?? null,
    number: data.number, typeName: type?.name ?? 'Trámite', statusLabel: st?.label ?? data.status, terminal: !!st?.terminal, createdAt: data.created_at,
    events: ((ev ?? []) as Row[]).map((e) => ({ label: e.to_status ? (type ? stateOf(type, e.to_status)?.label ?? e.to_status : e.to_status) : null, comment: e.comment, createdAt: e.created_at })),
  }
}

export async function countOpenRequests(db: Db): Promise<number> {
  const { data, error } = await t(db).from('requests').select('status, type_id').limit(5000)
  if (error) return 0
  const types = (await listRequestTypes(db)).types
  return ((data ?? []) as Row[]).filter((r) => {
    const ty = types.find((x) => x.id === r.type_id)
    return !ty || !stateOf(ty, r.status)?.terminal
  }).length
}
