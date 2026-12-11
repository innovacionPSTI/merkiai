/**
 * E23 · HU-341 · sub-portales dentro de un sitio (ADR-012).
 *
 * Un sub-portal es un ámbito con prefijo de ruta (`/<slug>/…`, un nivel) que
 * agrupa páginas y les da menú, encabezado/pie, tema parcial y editores propios,
 * heredando del portal raíz lo que no defina. La publicación puede ser directa o
 * con aprobación del administrador, por sub-portal.
 */
import type { Db } from '../client'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any

export type PublishMode = 'direct' | 'approval'
export interface SubportalStyle { accent?: string; logo_url?: string }
export interface Subportal { id: number; key: string; label: string; slug: string; publish_mode: PublishMode; style: SubportalStyle; enabled: boolean }

/** Primeros segmentos reservados por el sitio (rutas del sistema e idiomas). */
export const RESERVED_SUBPORTAL_SLUGS = [
  'api', 'archivos', 'account', 'auth', 'blog', 'bundles', 'buscar', 'cart', 'carrito', 'checkout', 'cuenta',
  'handler', 'login', 'register', 'reset-password', 'maintenance', 'membresias', 'pagar-saldo', 'pedido',
  'privacy', 'terms', 'servicio-pausado', 'shop', 'solicitudes', 'verificar', 'wishlist', 'kds', 'admin',
  'sitemap.xml', 'robots.txt', 'region_header', 'region_footer',
]

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,40}$/

/** Normaliza un texto a slug de sub-portal (minúsculas, sin tildes, guiones). PURA. */
export function slugifySubportal(s: string): string {
  return s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 41)
}

/**
 * Valida el prefijo de ruta: formato, no reservado, no es un código de idioma
 * (`en`, `es-co`) y no choca con colecciones ni páginas raíz. PURA.
 */
export function validateSubportalSlug(slug: string, taken: { collections?: string[]; rootPages?: string[]; subportals?: string[] } = {}): string | null {
  if (!SLUG_RE.test(slug)) return 'La dirección solo admite minúsculas, números y guiones (2 a 41 caracteres).'
  if (RESERVED_SUBPORTAL_SLUGS.includes(slug) || /^[a-z]{2}(-[a-z]{2})?$/.test(slug)) return 'Esa dirección está reservada por el sitio.'
  if (taken.collections?.includes(slug)) return 'Ya existe una colección con esa dirección.'
  if (taken.rootPages?.includes(slug)) return 'Ya existe una página con esa dirección.'
  if (taken.subportals?.includes(slug)) return 'Ya existe un sub-portal con esa dirección.'
  return null
}

/** Clave de la región de encabezado/pie propia de un sub-portal. PURA. */
export const subportalRegionKey = (kind: 'header' | 'footer', subportalKey: string) => `region_${kind}__${subportalKey}`

/** Sub-portal al que pertenece una ruta interna (`/ingenieria/admisiones` → ingenieria). PURA. */
export function subportalForPath(path: string | null | undefined, subportals: Pick<Subportal, 'key' | 'slug'>[]): string | null {
  const first = (path ?? '').split('?')[0].split('/').filter(Boolean)[0]
  return first ? subportals.find((s) => s.slug === first)?.key ?? null : null
}

/** Tema parcial saneado (acento hex y logo https). PURA. */
export function normalizeSubportalStyle(v: unknown): SubportalStyle {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  const out: SubportalStyle = {}
  if (typeof o.accent === 'string' && /^#[0-9a-f]{6}$/i.test(o.accent)) out.accent = o.accent.toLowerCase()
  if (typeof o.logo_url === 'string' && /^https:\/\/[^\s"'<>]{4,500}$/.test(o.logo_url)) out.logo_url = o.logo_url
  return out
}

/**
 * ¿Puede este editor publicar directamente? Los administradores sí; un editor
 * con alcance limitado solo si el sub-portal está en modo «directo». PURA.
 */
export function canPublishDirectly(scope: string[] | null, subportal: Pick<Subportal, 'publish_mode'> | null): boolean {
  if (scope === null) return true
  return !!subportal && subportal.publish_mode === 'direct'
}

// ── Lectura ──────────────────────────────────────────────────────────────────

const COLS = 'id, key, label, slug, publish_mode, style, enabled'
const toSp = (r: Record<string, unknown>): Subportal => ({ ...(r as unknown as Subportal), style: normalizeSubportalStyle(r.style) })

/** Sub-portales del tenant (el sitio solo ve los activos por RLS). Sin la migración → []. */
export async function listSubportals(db: Db, opts: { onlyEnabled?: boolean } = {}): Promise<Subportal[]> {
  let q = t(db).from('subportals').select(COLS).order('label')
  if (opts.onlyEnabled) q = q.eq('enabled', true)
  const { data, error } = await q
  return error ? [] : ((data ?? []) as Record<string, unknown>[]).map(toSp)
}

export async function getSubportal(db: Db, tenantId: string, key: string): Promise<Subportal | null> {
  const { data } = await t(db).from('subportals').select(COLS).eq('tenant_id', tenantId).eq('key', key).maybeSingle()
  return data ? toSp(data as Record<string, unknown>) : null
}

// ── Escritura (panel) ────────────────────────────────────────────────────────

export async function createSubportal(db: Db, tenantId: string, input: { label: string; slug?: string; publishMode?: PublishMode }): Promise<Subportal> {
  const label = input.label.trim().slice(0, 80)
  if (label.length < 2) throw new Error('Escribe el nombre del sub-portal.')
  const slug = slugifySubportal(input.slug?.trim() || label)
  const [{ data: cols }, { data: pages }, existing] = await Promise.all([
    t(db).from('collections').select('key').eq('tenant_id', tenantId),
    t(db).from('pages').select('slug').eq('tenant_id', tenantId).is('subportal_key', null),
    listSubportals(db),
  ])
  const bad = validateSubportalSlug(slug, {
    collections: ((cols ?? []) as Array<{ key: string }>).map((c) => c.key),
    rootPages: ((pages ?? []) as Array<{ slug: string }>).map((p) => p.slug),
    subportals: existing.map((s) => s.slug),
  })
  if (bad) throw new Error(bad)
  const { data, error } = await t(db).from('subportals').insert({ tenant_id: tenantId, key: slug, label, slug, publish_mode: input.publishMode === 'approval' ? 'approval' : 'direct' }).select(COLS).single()
  if (error) throw new Error('No se pudo crear el sub-portal.')
  // Portada del sub-portal: página en borrador en `/<slug>`.
  await t(db).from('pages').insert({ tenant_id: tenantId, key: `sp-${slug}`, label, slug, page_type: 'content', enabled: false, show_in_footer: false, subportal_key: slug }).then(() => undefined, () => undefined)
  // Regiones propias (vacías): mientras no tengan bloques se usan las del portal principal.
  await t(db).from('pages').insert([
    { tenant_id: tenantId, key: subportalRegionKey('header', slug), label: `${label} · Encabezado`, slug: `region-header-${slug}`, page_type: 'region', enabled: true, show_in_footer: false, subportal_key: slug },
    { tenant_id: tenantId, key: subportalRegionKey('footer', slug), label: `${label} · Pie`, slug: `region-footer-${slug}`, page_type: 'region', enabled: true, show_in_footer: false, subportal_key: slug },
  ]).then(() => undefined, () => undefined)
  return toSp(data as Record<string, unknown>)
}

export async function updateSubportal(db: Db, tenantId: string, key: string, patch: { label?: string; publishMode?: PublishMode; style?: unknown; enabled?: boolean }): Promise<void> {
  const row: Record<string, unknown> = {}
  if (patch.label !== undefined) { const l = patch.label.trim().slice(0, 80); if (l.length < 2) throw new Error('Nombre inválido.'); row.label = l }
  if (patch.publishMode !== undefined) row.publish_mode = patch.publishMode === 'approval' ? 'approval' : 'direct'
  if (patch.style !== undefined) row.style = normalizeSubportalStyle(patch.style)
  if (patch.enabled !== undefined) row.enabled = !!patch.enabled
  const { error } = await t(db).from('subportals').update(row).eq('tenant_id', tenantId).eq('key', key)
  if (error) throw new Error('No se pudo guardar el sub-portal.')
}

/** Elimina el sub-portal; sus páginas y menú quedan en el portal raíz como borrador. */
export async function deleteSubportal(db: Db, tenantId: string, key: string): Promise<void> {
  await t(db).from('pages').update({ subportal_key: null, enabled: false }).eq('tenant_id', tenantId).eq('subportal_key', key)
  await t(db).from('nav_items').delete().eq('tenant_id', tenantId).eq('subportal_key', key)
  const { error } = await t(db).from('subportals').delete().eq('tenant_id', tenantId).eq('key', key)
  if (error) throw new Error('No se pudo eliminar el sub-portal.')
}

// ── Editores y alcance ───────────────────────────────────────────────────────

export async function listSubportalEditors(db: Db, tenantId: string, key: string): Promise<string[]> {
  const { data } = await t(db).from('subportal_editors').select('email').eq('tenant_id', tenantId).eq('subportal_key', key).order('email')
  return ((data ?? []) as Array<{ email: string }>).map((r) => r.email)
}

export async function setSubportalEditors(db: Db, tenantId: string, key: string, emails: string[]): Promise<number> {
  const list = [...new Set(emails.map((e) => e.trim().toLowerCase()).filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)))].slice(0, 200)
  await t(db).from('subportal_editors').delete().eq('tenant_id', tenantId).eq('subportal_key', key)
  if (list.length) {
    const { error } = await t(db).from('subportal_editors').insert(list.map((email) => ({ tenant_id: tenantId, subportal_key: key, email })))
    if (error) throw new Error('No se pudieron guardar los editores.')
  }
  return list.length
}

/**
 * Alcance de un usuario del panel: `null` = todo el sitio (administradores, o
 * gestores sin asignación); lista = solo esos sub-portales (editor de sub-portal).
 */
export async function subportalScopeFor(db: Db, tenantId: string, user: { email: string; role: string }): Promise<string[] | null> {
  if (user.role === 'super_admin' || user.role === 'admin') return null
  const { data, error } = await t(db).from('subportal_editors').select('subportal_key').eq('tenant_id', tenantId).eq('email', user.email.trim().toLowerCase())
  if (error) return null
  const keys = ((data ?? []) as Array<{ subportal_key: string }>).map((r) => r.subportal_key)
  return keys.length ? keys : null
}

/** Sub-portal de una página (null = raíz). */
export async function pageSubportal(db: Db, tenantId: string, pageKey: string): Promise<{ exists: boolean; subportalKey: string | null; enabled: boolean }> {
  const { data } = await t(db).from('pages').select('subportal_key, enabled').eq('tenant_id', tenantId).eq('key', pageKey).maybeSingle()
  const r = data as { subportal_key: string | null; enabled: boolean } | null
  return { exists: !!r, subportalKey: r?.subportal_key ?? null, enabled: !!r?.enabled }
}

// ── Aprobación de publicación ────────────────────────────────────────────────

export async function requestPageReview(db: Db, tenantId: string, pageKey: string, email: string): Promise<void> {
  const { error } = await t(db).from('pages').update({ review_requested_at: new Date().toISOString(), review_requested_by: email }).eq('tenant_id', tenantId).eq('key', pageKey)
  if (error) throw new Error('No se pudo enviar a aprobación.')
}

export interface PendingReview { key: string; label: string; slug: string; subportal_key: string | null; review_requested_at: string; review_requested_by: string | null }

export async function listPendingReviews(db: Db, tenantId: string): Promise<PendingReview[]> {
  const { data, error } = await t(db).from('pages').select('key, label, slug, subportal_key, review_requested_at, review_requested_by').eq('tenant_id', tenantId).not('review_requested_at', 'is', null).order('review_requested_at')
  return error ? [] : (data ?? []) as PendingReview[]
}

/** El administrador aprueba (publica) o rechaza (deja en borrador) la solicitud. */
export async function resolvePageReview(db: Db, tenantId: string, pageKey: string, approve: boolean): Promise<void> {
  const patch: Record<string, unknown> = { review_requested_at: null, review_requested_by: null }
  if (approve) patch.enabled = true
  const { error } = await t(db).from('pages').update(patch).eq('tenant_id', tenantId).eq('key', pageKey)
  if (error) throw new Error('No se pudo resolver la solicitud.')
}

// ── Analítica por sub-portal ─────────────────────────────────────────────────

/** Suma una visita (agregada, sin datos personales). Nunca lanza. */
export async function recordPageView(db: Db, path: string, subportalKey: string | null): Promise<void> {
  await t(db).rpc('page_view_hit', { p_path: path.slice(0, 300), p_subportal: subportalKey ?? '' }).then(() => undefined, () => undefined)
}

export interface SubportalTraffic { key: string; views: number; topPages: Array<{ path: string; views: number }>; byDay: Array<{ day: string; views: number }> }

/** Agrega las visitas por sub-portal ('' = portal raíz). PURA. */
export function summarizePageViews(rows: Array<{ day: string; subportal_key: string; path: string; views: number }>): SubportalTraffic[] {
  const by = new Map<string, { views: number; pages: Map<string, number>; days: Map<string, number> }>()
  for (const r of rows) {
    const e = by.get(r.subportal_key) ?? { views: 0, pages: new Map(), days: new Map() }
    e.views += r.views
    e.pages.set(r.path, (e.pages.get(r.path) ?? 0) + r.views)
    e.days.set(r.day, (e.days.get(r.day) ?? 0) + r.views)
    by.set(r.subportal_key, e)
  }
  return [...by].map(([key, e]) => ({
    key, views: e.views,
    topPages: [...e.pages].map(([path, views]) => ({ path, views })).sort((a, b) => b.views - a.views).slice(0, 10),
    byDay: [...e.days].map(([day, views]) => ({ day, views })).sort((a, b) => a.day.localeCompare(b.day)),
  })).sort((a, b) => b.views - a.views)
}

export async function getPageViewReport(db: Db, tenantId: string, days = 30): Promise<SubportalTraffic[]> {
  const since = new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10)
  const { data, error } = await t(db).from('page_view_daily').select('day, subportal_key, path, views').eq('tenant_id', tenantId).gte('day', since).limit(50000)
  return error ? [] : summarizePageViews((data ?? []) as Array<{ day: string; subportal_key: string; path: string; views: number }>)
}

/** Sub-portal de un ítem del menú (null = raíz; `undefined` si no existe). */
export async function navItemSubportal(db: Db, tenantId: string, id: number): Promise<string | null | undefined> {
  const { data } = await t(db).from('nav_items').select('subportal_key').eq('tenant_id', tenantId).eq('id', id).maybeSingle()
  return data ? ((data as { subportal_key: string | null }).subportal_key ?? null) : undefined
}
