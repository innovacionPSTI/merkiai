/**
 * E23 · Portal institucional — piezas viables sobre el núcleo existente.
 *
 * - HU-340: plantillas de tipos de contenido de portal (noticias, eventos,
 *   dependencias, directorio, normativa) sobre el motor de Colecciones (HU-353).
 * - HU-342: buscador del sitio (páginas, blog, registros de colecciones, productos).
 * - HU-343: control de acceso por página (pública / con sesión / miembros E20).
 */
import type { Db } from '../client'
import { isPageLive } from './page-schedule'
import type { CollectionField } from './collections'
import { sectionVisibility } from '../blocks/section-style'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>

// ── HU-343 · acceso por página ────────────────────────────────────────────────

export type PageAccess = 'public' | 'authenticated' | 'members' | 'groups'
export const PAGE_ACCESS: PageAccess[] = ['public', 'authenticated', 'members', 'groups']

export const normalizePageAccess = (v: unknown): PageAccess => (PAGE_ACCESS.includes(v as PageAccess) ? (v as PageAccess) : 'public')

/** Lista de ids de grupo saneada (enteros positivos, sin repetidos). PURA. */
export const normalizeGroupIds = (v: unknown): number[] =>
  Array.isArray(v) ? [...new Set(v.map(Number).filter((n) => Number.isInteger(n) && n > 0))] : []

/**
 * Decide si el visitante puede ver la página (o el archivo privado). PURO.
 * `groups`: con sesión y miembro de al menos uno de los grupos de la página;
 * sin grupos configurados nadie la ve (falla cerrada).
 */
export function canViewPage(
  access: unknown,
  viewer: { signedIn: boolean; activeMember: boolean; groupIds?: number[] },
  pageGroups?: unknown,
): { ok: true } | { ok: false; reason: 'login' | 'membership' | 'group' } {
  const a = normalizePageAccess(access)
  if (a === 'public') return { ok: true }
  if (!viewer.signedIn) return { ok: false, reason: 'login' }
  if (a === 'members' && !viewer.activeMember) return { ok: false, reason: 'membership' }
  if (a === 'groups') {
    const allowed = normalizeGroupIds(pageGroups)
    if (!allowed.some((g) => (viewer.groupIds ?? []).includes(g))) return { ok: false, reason: 'group' }
  }
  return { ok: true }
}

/** ¿El correo tiene una membresía activa o en prueba? (sin la migración 94 → false) */
export async function hasActiveMembership(db: Db, email: string): Promise<boolean> {
  const { data, error } = await t(db).from('memberships').select('id').eq('customer_email', email.trim().toLowerCase()).in('status', ['active', 'trialing']).limit(1)
  return !error && (data ?? []).length > 0
}

// ── HU-342 · buscador del sitio ───────────────────────────────────────────────

export type SearchKind = 'page' | 'post' | 'record' | 'product'
export interface SearchResult { kind: SearchKind; title: string; url: string; excerpt: string | null; score: number }

/** Normaliza la consulta (recorta, colapsa espacios, quita comodines de LIKE). PURO. */
export function normalizeQuery(q: unknown): string {
  return String(q ?? '').replace(/[%_\\,()*]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)
}

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Fragmento de ~160 caracteres alrededor de la primera coincidencia (texto plano). PURO. */
export function makeExcerpt(text: string | null | undefined, q: string, size = 160): string | null {
  if (!text) return null
  const plain = text.replace(/<[^>]*>/g, ' ').replace(/[#*_>`]/g, ' ').replace(/\s+/g, ' ').trim()
  if (!plain) return null
  const i = fold(plain).indexOf(fold(q.split(' ')[0] ?? ''))
  if (i < 0 || plain.length <= size) return plain.length > size ? `${plain.slice(0, size).trimEnd()}…` : plain
  const start = Math.max(0, i - Math.floor(size / 3))
  const out = plain.slice(start, start + size).trim()
  return `${start > 0 ? '…' : ''}${out}${start + size < plain.length ? '…' : ''}`
}

/** Puntaje: coincidencia en el título pesa más que en el cuerpo; título exacto/al inicio, más. PURO. */
export function scoreResult(title: string, body: string | null, q: string): number {
  const ft = fold(title), fq = fold(q)
  let s = 0
  if (ft === fq) s += 100
  else if (ft.startsWith(fq)) s += 60
  else if (ft.includes(fq)) s += 40
  for (const w of fq.split(' ').filter((x) => x.length > 2)) {
    if (ft.includes(w)) s += 10
    if (body && fold(body).includes(w)) s += 3
  }
  return s
}

/** Ordena por puntaje, deduplica por URL y recorta. PURO. */
export function rankResults(results: SearchResult[], limit = 30): SearchResult[] {
  const seen = new Set<string>()
  return [...results].sort((a, b) => b.score - a.score || a.title.localeCompare(b.title)).filter((r) => (seen.has(r.url) ? false : (seen.add(r.url), true))).slice(0, limit)
}

/** Texto plano de los campos de un registro de colección (para buscar/extractar). PURO. */
export function recordText(data: Record<string, unknown>): string {
  return Object.values(data ?? {}).filter((v) => typeof v === 'string' && !/^https?:\/\//.test(v)).join(' ')
}

/**
 * Busca en el sitio público. Solo contenido publicado y páginas PÚBLICAS (las de
 * intranet nunca aparecen). Cada fuente falla en silencio (p. ej. sin migración).
 */
/** Fila de `search_fulltext` (e17/128). */
interface FullTextRow { kind: 'post' | 'record' | 'product'; title: string; slug: string; collection_key: string | null; excerpt: string | null; rank: number }

async function fullTextSearch(db: Db, q: string): Promise<FullTextRow[] | null> {
  try {
    const { data, error } = await t(db).rpc('search_fulltext', { p_q: q, p_limit: 60 })
    return error ? null : ((data ?? []) as FullTextRow[])
  } catch {
    return null
  }
}

export async function searchSite(db: Db, rawQ: string, opts: { limit?: number; includeProducts?: boolean } = {}): Promise<SearchResult[]> {
  const q = normalizeQuery(rawQ)
  if (q.length < 2) return []
  const like = `%${q}%`
  // HU-342 · texto completo en español (e17/128): sin tildes, con raíces y prefijos.
  // Sin la migración (o si falla) sigue la coincidencia de texto de siempre.
  const fts = await fullTextSearch(db, q)
  const [pages, posts, records, products] = await Promise.all([
    t(db).from('pages').select('*').eq('enabled', true).or(`label.ilike.${like},meta_description.ilike.${like},meta_title.ilike.${like}`).limit(20),
    fts ? Promise.resolve({ data: [] }) : t(db).from('blog_posts').select('title, slug, excerpt, seo_desc').eq('published', true).or(`title.ilike.${like},excerpt.ilike.${like}`).limit(20),
    fts ? Promise.resolve({ data: [] }) : t(db).from('collection_items').select('collection_key, slug, title, data').eq('status', 'published').ilike('title', like).limit(30),
    fts || opts.includeProducts === false ? Promise.resolve({ data: [] }) : t(db).from('products').select('name, slug, description').eq('active', true).ilike('name', like).limit(20),
  ])
  const out: SearchResult[] = []
  for (const r of fts ?? []) {
    if (r.kind === 'product' && opts.includeProducts === false) continue
    const url = r.kind === 'post' ? `/blog/${r.slug}` : r.kind === 'record' ? `/${r.collection_key}/${r.slug}` : `/shop/${r.slug}`
    out.push({ kind: r.kind, title: r.title, url, excerpt: makeExcerpt(r.excerpt, q), score: scoreResult(r.title, r.excerpt, q) + Math.round(Number(r.rank) * 20) })
  }
  // HU-377 · coincidencias DENTRO de los bloques de las páginas (títulos, textos, ítems).
  const blockHits = await searchBlocks(db, like)
  const blockKeys = [...new Set(blockHits.map((h) => h.pageKey))]
  const pagesByKey = new Map<string, Row>()
  if (blockKeys.length) {
    const { data } = await t(db).from('pages').select('*').eq('enabled', true).in('key', blockKeys).limit(50)
    for (const p of (data ?? []) as Row[]) pagesByKey.set(p.key, p)
  }
  for (const h of blockHits) {
    const p = pagesByKey.get(h.pageKey)
    if (!p || p.page_type === 'region' || normalizePageAccess(p.access) !== 'public' || !p.slug || !isPageLive(p)) continue
    const title = p.meta_title || p.label
    out.push({ kind: 'page', title, url: p.slug === 'home' ? '/' : `/${p.slug}`, excerpt: makeExcerpt(h.text, q), score: scoreResult(h.title ?? '', h.text, q) })
  }
  for (const p of (pages.data ?? []) as Row[]) {
    if (p.page_type === 'region' || normalizePageAccess(p.access) !== 'public' || !p.slug || !isPageLive(p)) continue
    const title = p.meta_title || p.label
    out.push({ kind: 'page', title, url: p.slug === 'home' ? '/' : `/${p.slug}`, excerpt: makeExcerpt(p.meta_description, q), score: scoreResult(title, p.meta_description, q) + 5 })
  }
  for (const b of (posts.data ?? []) as Row[]) {
    out.push({ kind: 'post', title: b.title, url: `/blog/${b.slug}`, excerpt: makeExcerpt(b.excerpt ?? b.seo_desc, q), score: scoreResult(b.title, b.excerpt, q) })
  }
  for (const r of (records.data ?? []) as Row[]) {
    const body = recordText(r.data ?? {})
    out.push({ kind: 'record', title: r.title ?? r.slug, url: `/${r.collection_key}/${r.slug}`, excerpt: makeExcerpt(body, q), score: scoreResult(r.title ?? '', body, q) })
  }
  for (const pr of (products.data ?? []) as Row[]) {
    out.push({ kind: 'product', title: pr.name, url: `/shop/${pr.slug}`, excerpt: makeExcerpt(pr.description, q), score: scoreResult(pr.name, pr.description, q) })
  }
  return rankResults(out, opts.limit ?? 30)
}

/**
 * Bloques publicados que contienen la consulta. Excluye bloques ocultos y los que
 * solo ven ciertos visitantes (HU-376), para no filtrar contenido privado.
 */
async function searchBlocks(db: Db, like: string): Promise<Array<{ pageKey: string; title: string | null; text: string }>> {
  const [secs, items] = await Promise.all([
    t(db).from('page_sections').select('id, page_key, title, subtitle, body, settings, enabled').eq('enabled', true).or(`title.ilike.${like},subtitle.ilike.${like},body.ilike.${like}`).limit(40),
    t(db).from('section_items').select('section_id, title, description').eq('enabled', true).or(`title.ilike.${like},description.ilike.${like}`).limit(40),
  ])
  const hits: Array<{ pageKey: string; title: string | null; text: string }> = []
  for (const r of (secs.data ?? []) as Row[]) {
    if (!r.page_key || sectionVisibility(r.settings) !== 'all') continue
    hits.push({ pageKey: r.page_key, title: r.title ?? null, text: [r.title, r.subtitle, r.body].filter(Boolean).join(' ') })
  }
  const itemRows = (items.data ?? []) as Row[]
  const secIds = [...new Set(itemRows.map((i) => i.section_id).filter(Boolean))]
  if (secIds.length) {
    const { data } = await t(db).from('page_sections').select('id, page_key, settings, enabled').in('id', secIds)
    const byId = new Map<number, Row>(((data ?? []) as Row[]).map((r) => [Number(r.id), r]))
    for (const i of itemRows) {
      const sec = byId.get(Number(i.section_id))
      if (!sec?.enabled || !sec.page_key || sectionVisibility(sec.settings) !== 'all') continue
      hits.push({ pageKey: sec.page_key, title: i.title ?? null, text: [i.title, i.description].filter(Boolean).join(' ') })
    }
  }
  return hits
}

// ── HU-340 · tipos de contenido de portal (plantillas de Colecciones) ─────────

export interface PortalCollectionTemplate { key: string; label: string; label_plural: string; description: string; icon: string; fields: CollectionField[] }

export const PORTAL_COLLECTION_TEMPLATES: PortalCollectionTemplate[] = [
  {
    key: 'noticias', label: 'Noticia', label_plural: 'Noticias', icon: 'newsletter', description: 'Noticias y comunicados con fecha, imagen y resumen.',
    fields: [
      { key: 'titulo', label: 'Título', type: 'text', required: true },
      { key: 'fecha', label: 'Fecha de publicación', type: 'date', required: true },
      { key: 'resumen', label: 'Resumen', type: 'textarea' },
      { key: 'imagen', label: 'Imagen', type: 'image' },
      { key: 'cuerpo', label: 'Contenido', type: 'richtext' },
      { key: 'dependencia', label: 'Dependencia', type: 'relation', relationTo: 'dependencias' },
    ],
  },
  {
    key: 'eventos', label: 'Evento', label_plural: 'Eventos', icon: 'calendar', description: 'Agenda de eventos con fecha, lugar e inscripción.',
    fields: [
      { key: 'titulo', label: 'Nombre del evento', type: 'text', required: true },
      { key: 'fecha', label: 'Fecha de inicio', type: 'date', required: true },
      { key: 'fecha_fin', label: 'Fecha de fin', type: 'date' },
      { key: 'lugar', label: 'Lugar', type: 'text' },
      { key: 'modalidad', label: 'Modalidad', type: 'select', options: [{ value: 'presencial', label: 'Presencial' }, { value: 'virtual', label: 'Virtual' }, { value: 'hibrida', label: 'Híbrida' }] },
      { key: 'descripcion', label: 'Descripción', type: 'richtext' },
      { key: 'inscripcion', label: 'Enlace de inscripción', type: 'url' },
      { key: 'imagen', label: 'Imagen', type: 'image' },
    ],
  },
  {
    key: 'dependencias', label: 'Dependencia', label_plural: 'Dependencias', icon: 'grid', description: 'Facultades, áreas u oficinas con su información de contacto.',
    fields: [
      { key: 'nombre', label: 'Nombre', type: 'text', required: true },
      { key: 'descripcion', label: 'Descripción', type: 'richtext' },
      { key: 'correo', label: 'Correo', type: 'text' },
      { key: 'telefono', label: 'Teléfono', type: 'text' },
      { key: 'ubicacion', label: 'Ubicación', type: 'text' },
      { key: 'imagen', label: 'Imagen', type: 'image' },
    ],
  },
  {
    key: 'directorio', label: 'Persona', label_plural: 'Directorio', icon: 'user', description: 'Directorio de personas: cargo, dependencia y contacto.',
    fields: [
      { key: 'nombre', label: 'Nombre completo', type: 'text', required: true },
      { key: 'cargo', label: 'Cargo', type: 'text' },
      { key: 'dependencia', label: 'Dependencia', type: 'relation', relationTo: 'dependencias' },
      { key: 'correo', label: 'Correo', type: 'text' },
      { key: 'telefono', label: 'Teléfono / extensión', type: 'text' },
      { key: 'foto', label: 'Foto', type: 'image' },
    ],
  },
  {
    key: 'normativa', label: 'Documento', label_plural: 'Normativa y documentos', icon: 'audit', description: 'Acuerdos, resoluciones, reglamentos y documentos descargables.',
    fields: [
      { key: 'titulo', label: 'Título', type: 'text', required: true },
      { key: 'tipo', label: 'Tipo', type: 'select', options: [{ value: 'acuerdo', label: 'Acuerdo' }, { value: 'resolucion', label: 'Resolución' }, { value: 'reglamento', label: 'Reglamento' }, { value: 'circular', label: 'Circular' }, { value: 'otro', label: 'Otro' }] },
      { key: 'numero', label: 'Número', type: 'text' },
      { key: 'fecha', label: 'Fecha de expedición', type: 'date' },
      // HU-340 · vigencia: estado, desde cuándo rige y qué norma la modifica o deroga.
      { key: 'estado', label: 'Estado', type: 'select', options: [{ value: 'vigente', label: 'Vigente' }, { value: 'modificada', label: 'Modificada' }, { value: 'derogada', label: 'Derogada' }] },
      { key: 'vigente_desde', label: 'Vigente desde', type: 'date' },
      { key: 'vigente_hasta', label: 'Vigente hasta', type: 'date' },
      { key: 'modificada_por', label: 'Modificada o derogada por (número)', type: 'text' },
      { key: 'archivo', label: 'Archivo', type: 'file', required: true },
      { key: 'resumen', label: 'Resumen', type: 'textarea' },
    ],
  },
]

export const getPortalTemplate = (key: string) => PORTAL_COLLECTION_TEMPLATES.find((tpl) => tpl.key === key) ?? null

// ── HU-343 · grupos de la intranet ────────────────────────────────────────────

export interface PortalGroup { id: number; name: string; members: number }

const cleanEmail = (e: string) => e.trim().toLowerCase()
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Correos válidos, en minúscula y sin repetir, desde texto libre (líneas, comas o «;»). PURA. */
export function parseEmailList(text: string): { emails: string[]; invalid: string[] } {
  const parts = text.split(/[\n,;]+/).map(cleanEmail).filter(Boolean)
  const emails = [...new Set(parts.filter((e) => EMAIL_RE.test(e) && e.length <= 254))]
  return { emails, invalid: parts.filter((e) => !EMAIL_RE.test(e) || e.length > 254) }
}

export async function listPortalGroups(db: Db, tenantId: string): Promise<PortalGroup[]> {
  const [{ data: groups }, { data: members }] = await Promise.all([
    t(db).from('portal_groups').select('id, name').eq('tenant_id', tenantId).order('name'),
    t(db).from('portal_group_members').select('group_id').eq('tenant_id', tenantId).limit(50000),
  ])
  const count = new Map<number, number>()
  for (const m of (members ?? []) as Array<{ group_id: number }>) count.set(m.group_id, (count.get(m.group_id) ?? 0) + 1)
  return ((groups ?? []) as Array<{ id: number; name: string }>).map((g) => ({ id: g.id, name: g.name, members: count.get(g.id) ?? 0 }))
}

export async function createPortalGroup(db: Db, tenantId: string, name: string): Promise<PortalGroup> {
  const n = name.trim().slice(0, 60)
  if (n.length < 2) throw new Error('Escribe el nombre del grupo.')
  const { data, error } = await t(db).from('portal_groups').insert({ tenant_id: tenantId, name: n }).select('id, name').single()
  if (error) throw new Error(String(error.message ?? '').includes('duplicate') ? 'Ya existe un grupo con ese nombre.' : 'No se pudo crear el grupo.')
  return { ...(data as { id: number; name: string }), members: 0 }
}

export async function renamePortalGroup(db: Db, tenantId: string, id: number, name: string): Promise<void> {
  const n = name.trim().slice(0, 60)
  if (n.length < 2) throw new Error('Escribe el nombre del grupo.')
  const { error } = await t(db).from('portal_groups').update({ name: n }).eq('tenant_id', tenantId).eq('id', id)
  if (error) throw new Error('No se pudo renombrar el grupo.')
}

export async function deletePortalGroup(db: Db, tenantId: string, id: number): Promise<void> {
  const { error } = await t(db).from('portal_groups').delete().eq('tenant_id', tenantId).eq('id', id)
  if (error) throw new Error('No se pudo eliminar el grupo.')
}

export async function listPortalGroupMembers(db: Db, tenantId: string, groupId: number): Promise<string[]> {
  const { data } = await t(db).from('portal_group_members').select('email').eq('tenant_id', tenantId).eq('group_id', groupId).order('email').limit(20000)
  return ((data ?? []) as Array<{ email: string }>).map((m) => m.email)
}

/** Reemplaza los miembros del grupo por la lista dada (máx. 5000). */
export async function setPortalGroupMembers(db: Db, tenantId: string, groupId: number, emails: string[]): Promise<number> {
  const list = [...new Set(emails.map(cleanEmail).filter((e) => EMAIL_RE.test(e)))].slice(0, 5000)
  const { data: g } = await t(db).from('portal_groups').select('id').eq('tenant_id', tenantId).eq('id', groupId).maybeSingle()
  if (!g) throw new Error('Grupo no encontrado.')
  const { error: delErr } = await t(db).from('portal_group_members').delete().eq('tenant_id', tenantId).eq('group_id', groupId)
  if (delErr) throw new Error('No se pudieron actualizar los miembros.')
  for (let i = 0; i < list.length; i += 500) {
    const { error } = await t(db).from('portal_group_members').insert(list.slice(i, i + 500).map((email) => ({ tenant_id: tenantId, group_id: groupId, email })))
    if (error) throw new Error('No se pudieron guardar los miembros.')
  }
  return list.length
}

/** Grupos a los que pertenece un correo (sin la migración e17/118 → []). */
export async function viewerGroupIds(db: Db, tenantId: string, email: string): Promise<number[]> {
  const { data, error } = await t(db).from('portal_group_members').select('group_id').eq('tenant_id', tenantId).eq('email', cleanEmail(email))
  return error ? [] : ((data ?? []) as Array<{ group_id: number }>).map((r) => Number(r.group_id))
}

// ── HU-343 · archivos privados ────────────────────────────────────────────────

export type PrivateFileAccess = 'authenticated' | 'members' | 'groups'
export interface PrivateFile { id: string; name: string; path: string; mime: string; size_bytes: number; access: PrivateFileAccess; access_groups: number[] | null; created_at: string }

export const PRIVATE_FILE_MAX_BYTES = 20 * 1024 * 1024
export const PRIVATE_BUCKET = 'private'

const OFFICE: Record<string, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}

/**
 * Tipo real del archivo por sus primeros bytes (el content-type del navegador es
 * falsificable). Acepta PDF, imágenes, Office (docx/xlsx/pptx) y texto/CSV. PURA.
 */
export function detectPrivateFileType(bytes: Uint8Array, name: string): string | null {
  const b = (i: number) => bytes[i] ?? -1
  const ext = (name.split('.').pop() ?? '').toLowerCase()
  if (b(0) === 0x25 && b(1) === 0x50 && b(2) === 0x44 && b(3) === 0x46) return 'application/pdf'
  if (b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) return 'image/jpeg'
  if (b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4e && b(3) === 0x47) return 'image/png'
  if (b(0) === 0x52 && b(1) === 0x49 && b(2) === 0x46 && b(3) === 0x46 && b(8) === 0x57 && b(9) === 0x45 && b(10) === 0x42 && b(11) === 0x50) return 'image/webp'
  if (b(0) === 0x50 && b(1) === 0x4b && b(2) === 0x03 && b(3) === 0x04) return OFFICE[ext] ?? null
  if ((ext === 'txt' || ext === 'csv') && bytes.length > 0) {
    const head = bytes.subarray(0, 4096)
    if (head.some((x) => x === 0)) return null
    return ext === 'csv' ? 'text/csv' : 'text/plain'
  }
  return null
}

/** Nombre seguro para la clave del objeto (sin rutas ni caracteres raros). PURA. */
export function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? 'archivo'
  const clean = base.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/-+/g, '-').replace(/^[-.]+/, '')
  return (clean || 'archivo').slice(-120)
}

export async function listPrivateFiles(db: Db, tenantId: string): Promise<PrivateFile[]> {
  const { data } = await t(db).from('private_files').select('id, name, path, mime, size_bytes, access, access_groups, created_at').eq('tenant_id', tenantId).order('created_at', { ascending: false }).limit(1000)
  return (data ?? []) as PrivateFile[]
}

export async function getPrivateFile(db: Db, tenantId: string, id: string): Promise<PrivateFile | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  const { data } = await t(db).from('private_files').select('id, name, path, mime, size_bytes, access, access_groups, created_at').eq('tenant_id', tenantId).eq('id', id).maybeSingle()
  return (data as PrivateFile | null) ?? null
}

export async function registerPrivateFile(db: Db, tenantId: string, input: { name: string; path: string; mime: string; size: number; access?: PrivateFileAccess; groups?: number[]; createdBy?: string | null }): Promise<PrivateFile> {
  const access: PrivateFileAccess = input.access === 'members' || input.access === 'groups' ? input.access : 'authenticated'
  const { data, error } = await t(db).from('private_files').insert({
    tenant_id: tenantId, name: input.name.slice(0, 200), path: input.path, mime: input.mime, size_bytes: input.size,
    access, access_groups: access === 'groups' ? normalizeGroupIds(input.groups) : null, created_by: input.createdBy ?? null,
  }).select('id, name, path, mime, size_bytes, access, access_groups, created_at').single()
  if (error) throw new Error('No se pudo registrar el archivo.')
  return data as PrivateFile
}

export async function updatePrivateFileAccess(db: Db, tenantId: string, id: string, access: PrivateFileAccess, groups?: number[]): Promise<void> {
  const a: PrivateFileAccess = access === 'members' || access === 'groups' ? access : 'authenticated'
  const { error } = await t(db).from('private_files').update({ access: a, access_groups: a === 'groups' ? normalizeGroupIds(groups) : null }).eq('tenant_id', tenantId).eq('id', id)
  if (error) throw new Error('No se pudo actualizar el archivo.')
}

/** Borra el registro y devuelve la clave del objeto para que el llamador lo quite del bucket. */
export async function deletePrivateFile(db: Db, tenantId: string, id: string): Promise<string | null> {
  const f = await getPrivateFile(db, tenantId, id)
  if (!f) return null
  const { error } = await t(db).from('private_files').delete().eq('tenant_id', tenantId).eq('id', id)
  if (error) throw new Error('No se pudo eliminar el archivo.')
  return f.path
}

/** Sube el objeto al bucket privado con el cliente del tenant (RLS de storage por prefijo). */
export async function uploadPrivateObject(db: Db, path: string, bytes: Uint8Array, mime: string): Promise<boolean> {
  const { error } = await t(db).storage.from(PRIVATE_BUCKET).upload(path, bytes, { contentType: mime, upsert: false })
  return !error
}

export async function removePrivateObject(db: Db, path: string): Promise<void> {
  await t(db).storage.from(PRIVATE_BUCKET).remove([path]).catch(() => undefined)
}

/** URL firmada de corta vida (por defecto 60 s) que descarga el archivo con su nombre. */
export async function signPrivateFileUrl(db: Db, file: Pick<PrivateFile, 'path' | 'name'>, seconds = 60): Promise<string | null> {
  const { data, error } = await t(db).storage.from(PRIVATE_BUCKET).createSignedUrl(file.path, seconds, { download: file.name })
  return error || !data?.signedUrl ? null : String(data.signedUrl)
}
