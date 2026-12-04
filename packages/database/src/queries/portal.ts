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

export type PageAccess = 'public' | 'authenticated' | 'members'
export const PAGE_ACCESS: PageAccess[] = ['public', 'authenticated', 'members']

export const normalizePageAccess = (v: unknown): PageAccess => (PAGE_ACCESS.includes(v as PageAccess) ? (v as PageAccess) : 'public')

/** Decide si el visitante puede ver la página. PURO. */
export function canViewPage(access: unknown, viewer: { signedIn: boolean; activeMember: boolean }): { ok: true } | { ok: false; reason: 'login' | 'membership' } {
  const a = normalizePageAccess(access)
  if (a === 'public') return { ok: true }
  if (!viewer.signedIn) return { ok: false, reason: 'login' }
  if (a === 'members' && !viewer.activeMember) return { ok: false, reason: 'membership' }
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
export async function searchSite(db: Db, rawQ: string, opts: { limit?: number; includeProducts?: boolean } = {}): Promise<SearchResult[]> {
  const q = normalizeQuery(rawQ)
  if (q.length < 2) return []
  const like = `%${q}%`
  const [pages, posts, records, products] = await Promise.all([
    t(db).from('pages').select('*').eq('enabled', true).or(`label.ilike.${like},meta_description.ilike.${like},meta_title.ilike.${like}`).limit(20),
    t(db).from('blog_posts').select('title, slug, excerpt, seo_desc').eq('published', true).or(`title.ilike.${like},excerpt.ilike.${like}`).limit(20),
    t(db).from('collection_items').select('collection_key, slug, title, data').eq('status', 'published').ilike('title', like).limit(30),
    opts.includeProducts === false ? Promise.resolve({ data: [] }) : t(db).from('products').select('name, slug, description').eq('active', true).ilike('name', like).limit(20),
  ])
  const out: SearchResult[] = []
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
      { key: 'archivo', label: 'Archivo', type: 'file', required: true },
      { key: 'resumen', label: 'Resumen', type: 'textarea' },
    ],
  },
]

export const getPortalTemplate = (key: string) => PORTAL_COLLECTION_TEMPLATES.find((tpl) => tpl.key === key) ?? null
