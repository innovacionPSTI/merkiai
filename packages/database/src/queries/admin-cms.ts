/**
 * HU-439 · Operaciones del CMS del panel: duplicar secciones/ítems, tipo de un
 * bloque, navegación y medios. Cliente admin con RLS por tenant.
 */
import type { PostgrestError } from '@supabase/supabase-js'
import type { Db } from '../client'
import type { Database } from '../types'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any
type NavRow = Database['public']['Tables']['nav_items']['Row']
type NavInsert = Database['public']['Tables']['nav_items']['Insert']
type NavUpdate = Database['public']['Tables']['nav_items']['Update']
type MediaRow = Database['public']['Tables']['media_assets']['Row']

// Columnas que se copian al duplicar (sin id/section_key/tenant_id/draft/timestamps).
const SECTION_COLS = ['page_key', 'section_type', 'title', 'subtitle', 'body', 'image_url', 'cta_label', 'cta_url', 'enabled', 'settings']
const ITEM_COLS = ['section_id', 'item_type', 'icon', 'title', 'description', 'question', 'answer', 'image_url', 'image_url_mobile', 'link_url', 'cta_text', 'metadata', 'enabled']

function pick(row: Record<string, unknown>, cols: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const c of cols) if (c in row) out[c] = row[c]
  return out
}

export type DuplicateResult = { ok: true; id: number } | { ok: false; notFound: true } | { ok: false; error: string }

/**
 * Duplica una sección (con sus ítems) o un ítem; la copia va al final
 * (mayor `order_index` + 1). `section_key`/ids los regenera la BD.
 */
export async function duplicateCmsNode(db: Db, tenantId: string, resource: 'sections' | 'items', id: number): Promise<DuplicateResult> {
  const now = new Date().toISOString()
  if (resource === 'sections') {
    const { data: row } = await t(db).from('page_sections').select('*').eq('id', id).maybeSingle()
    if (!row) return { ok: false, notFound: true }
    const { data: maxRow } = await t(db).from('page_sections').select('order_index').eq('page_key', row.page_key).order('order_index', { ascending: false }).limit(1).maybeSingle()
    const order_index = (maxRow?.order_index ?? row.order_index ?? 0) + 1
    const { data: created, error } = await t(db).from('page_sections')
      .insert({ ...pick(row, SECTION_COLS), tenant_id: tenantId, order_index, created_at: now, updated_at: now })
      .select().single()
    if (error) return { ok: false, error: error.message }
    const { data: items } = await t(db).from('section_items').select('*').eq('section_id', id).order('order_index')
    for (const it of items ?? []) {
      await t(db).from('section_items').insert({ ...pick(it, ITEM_COLS), section_id: created.id, tenant_id: tenantId, created_at: now, updated_at: now })
    }
    return { ok: true, id: created.id }
  }
  const { data: row } = await t(db).from('section_items').select('*').eq('id', id).maybeSingle()
  if (!row) return { ok: false, notFound: true }
  const { data: maxRow } = await t(db).from('section_items').select('order_index').eq('section_id', row.section_id).order('order_index', { ascending: false }).limit(1).maybeSingle()
  const order_index = (maxRow?.order_index ?? row.order_index ?? 0) + 1
  const { data: created, error } = await t(db).from('section_items')
    .insert({ ...pick(row, ITEM_COLS), tenant_id: tenantId, order_index, created_at: now, updated_at: now })
    .select().single()
  if (error) return { ok: false, error: error.message }
  return { ok: true, id: created.id }
}

/** Tipo de bloque de una sección (`section_type`) o de un ítem (`item_type`). */
export async function getCmsNodeType(db: Db, resource: 'sections' | 'items', id: number): Promise<string | null> {
  const table = resource === 'sections' ? 'page_sections' : 'section_items'
  const col = resource === 'sections' ? 'section_type' : 'item_type'
  const { data } = await t(db).from(table).select(col).eq('id', id).maybeSingle()
  return (data?.[col] as string | undefined) ?? null
}

/** HU-378 · Ventana de publicación guardada de una página (acotada por RLS). */
export async function getCmsPage(db: Db, key: string): Promise<{ data: Record<string, unknown> | null }> {
  const { data } = await t(db).from('pages').select('*').eq('key', key).maybeSingle()
  return { data: (data as Record<string, unknown> | null) ?? null }
}

// ── navegación ───────────────────────────────────────────────────────────────

export async function listNavItemsResult(db: Db): Promise<{ data: NavRow[] | null; error: PostgrestError | null }> {
  const { data, error } = await db.from('nav_items').select('*').order('order_index')
  return { data: (data as NavRow[] | null) ?? null, error }
}

export async function insertNavItem(row: NavInsert, db: Db): Promise<{ data: NavRow | null; error: PostgrestError | null }> {
  const { data, error } = await db.from('nav_items').insert(row).select().single()
  return { data: (data as NavRow | null) ?? null, error }
}

export async function patchNavItem(id: number, patch: NavUpdate, db: Db): Promise<{ data: NavRow | null; error: PostgrestError | null }> {
  const { data, error } = await db.from('nav_items').update(patch).eq('id', id).select().single()
  return { data: (data as NavRow | null) ?? null, error }
}

export async function removeNavItem(id: number, db: Db): Promise<{ error: PostgrestError | null }> {
  const { error } = await db.from('nav_items').delete().eq('id', id)
  return { error }
}

// ── medios ───────────────────────────────────────────────────────────────────

export async function searchMediaAssets(db: Db, opts: { limit: number; mimePrefix?: string | null }): Promise<{ data: MediaRow[] | null; error: PostgrestError | null }> {
  let q = db.from('media_assets').select('*').order('created_at', { ascending: false }).limit(opts.limit)
  if (opts.mimePrefix) q = q.ilike('mime_type', `${opts.mimePrefix}%`)
  const { data, error } = await q
  return { data: (data as MediaRow[] | null) ?? null, error }
}

export async function removeMediaAsset(key: string, db: Db): Promise<{ error: PostgrestError | null }> {
  const { error } = await db.from('media_assets').delete().eq('key', key)
  return { error }
}

export async function updateMediaAltText(key: string, altText: string | null, db: Db): Promise<{ data: MediaRow | null; error: PostgrestError | null }> {
  const { data, error } = await db.from('media_assets').update({ alt_text: altText, updated_at: new Date().toISOString() }).eq('key', key).select().single()
  return { data: (data as MediaRow | null) ?? null, error }
}

// ── CRUD genérico de las tablas del CMS (pages / page_sections / section_items) ─

export type CmsTable = 'pages' | 'page_sections' | 'section_items'
const CMS_TABLES: readonly CmsTable[] = ['pages', 'page_sections', 'section_items']
function assertCmsTable(table: string): asserts table is CmsTable {
  if (!CMS_TABLES.includes(table as CmsTable)) throw new Error(`[cms] tabla no permitida: ${table}`)
}

export async function listCmsRows(
  db: Db, table: CmsTable, filter?: { field: string; value: string | number },
): Promise<{ data: Record<string, unknown>[] | null; error: PostgrestError | null }> {
  assertCmsTable(table)
  let q = t(db).from(table).select('*').order('order_index')
  if (filter) q = q.eq(filter.field, filter.value)
  const { data, error } = await q
  return { data: data ?? null, error }
}

export async function insertCmsRow(db: Db, table: CmsTable, row: Record<string, unknown>): Promise<{ data: Record<string, unknown> | null; error: PostgrestError | null }> {
  assertCmsTable(table)
  const { data, error } = await t(db).from(table).insert(row).select().single()
  return { data: data ?? null, error }
}

export async function updateCmsRow(
  db: Db, table: CmsTable, pk: { field: 'key' | 'id'; value: string | number }, patch: Record<string, unknown>,
): Promise<{ data: Record<string, unknown> | null; error: PostgrestError | null }> {
  assertCmsTable(table)
  const { data, error } = await t(db).from(table).update(patch).eq(pk.field, pk.value).select().single()
  return { data: data ?? null, error }
}

export async function deleteCmsRow(db: Db, table: CmsTable, pk: { field: 'key' | 'id'; value: string | number }): Promise<{ error: PostgrestError | null }> {
  assertCmsTable(table)
  const { error } = await t(db).from(table).delete().eq(pk.field, pk.value)
  return { error }
}

export async function countTenantPages(db: Db, tenantId: string): Promise<number> {
  const { count } = await db.from('pages').select('key', { count: 'exact', head: true }).eq('tenant_id', tenantId)
  return count ?? 0
}

// ── plantillas visuales (themes) ─────────────────────────────────────────────

type ThemeRow = Database['public']['Tables']['themes']['Row']
type ThemeInsert = Database['public']['Tables']['themes']['Insert']
type ThemeUpdate = Database['public']['Tables']['themes']['Update']

export async function listThemes(db: Db): Promise<{ data: ThemeRow[] | null; error: PostgrestError | null }> {
  const { data, error } = await db.from('themes').select('*').order('created_at', { ascending: true })
  return { data: (data as ThemeRow[] | null) ?? null, error }
}

export async function getTheme(id: number, db: Db): Promise<{ data: ThemeRow | null; error: PostgrestError | null }> {
  const { data, error } = await db.from('themes').select('*').eq('id', id).maybeSingle()
  return { data: (data as ThemeRow | null) ?? null, error }
}

export async function insertTheme(row: ThemeInsert, db: Db): Promise<{ data: ThemeRow | null; error: PostgrestError | null }> {
  const { data, error } = await db.from('themes').insert(row).select().single()
  return { data: (data as ThemeRow | null) ?? null, error }
}

export async function patchTheme(id: number, patch: ThemeUpdate, db: Db): Promise<{ data: ThemeRow | null; error: PostgrestError | null }> {
  const { data, error } = await db.from('themes').update(patch).eq('id', id).select().single()
  return { data: (data as ThemeRow | null) ?? null, error }
}

/** Deja activa solo la plantilla indicada. */
export async function activateTheme(id: number, db: Db): Promise<{ error: PostgrestError | null }> {
  await db.from('themes').update({ is_active: false }).eq('is_active', true)
  const { error } = await db.from('themes').update({ is_active: true }).eq('id', id)
  return { error }
}

export async function removeTheme(id: number, db: Db): Promise<{ error: PostgrestError | null }> {
  const { error } = await db.from('themes').delete().eq('id', id)
  return { error }
}
