/**
 * HU-127 · Historial de versiones y restauración de páginas del CMS.
 *
 * Una revisión es la foto completa de una página: su fila en `pages`, sus
 * `page_sections` y los `section_items` de esas secciones (incluye orden,
 * layout, borradores y traducciones). Se captura tras cada cambio guardado;
 * los cambios seguidos del mismo autor (ventana de 2 min) se agrupan en una
 * sola revisión. Restaurar vuelve la página a la foto y deja una revisión nueva
 * (más la foto previa como `before_restore`): nunca se pierde historial.
 */
import type { Db } from '../client'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any

export type RevisionReason = 'edit' | 'publish' | 'restore' | 'before_restore' | 'import'

export interface PageSnapshot {
  page: Row | null
  sections: Row[]
  items: Row[]
}

export interface ContentRevision {
  id: number
  pageKey: string
  summary: string | null
  reason: RevisionReason
  authorEmail: string | null
  createdAt: string
}

const COALESCE_MS = 2 * 60_000
const MAX_REVISIONS_PER_PAGE = 50
/** Campos que cambian solos y no cuentan como diferencia. */
const VOLATILE = new Set(['updated_at', 'created_at'])

// ── Puras ─────────────────────────────────────────────────────────────────────

function stable(row: Row | null | undefined): string {
  if (!row) return ''
  const o: Row = {}
  for (const k of Object.keys(row).sort()) if (!VOLATILE.has(k)) o[k] = row[k]
  return JSON.stringify(o)
}

export interface SnapshotDiff {
  pageChanged: boolean
  sectionsAdded: number
  sectionsRemoved: number
  sectionsChanged: number
  itemsAdded: number
  itemsRemoved: number
  itemsChanged: number
  reordered: boolean
}

/** Diferencias entre dos fotos de la misma página. PURO. */
export function diffSnapshots(prev: PageSnapshot | null, next: PageSnapshot): SnapshotDiff {
  const p = prev ?? { page: null, sections: [], items: [] }
  const byId = (rows: Row[]) => new Map(rows.map((r) => [r.id, r]))
  const ps = byId(p.sections), ns = byId(next.sections)
  const pi = byId(p.items), ni = byId(next.items)
  let sectionsChanged = 0, itemsChanged = 0, reordered = false
  for (const [id, r] of ns) {
    const old = ps.get(id)
    if (!old) continue
    if (old.order_index !== r.order_index) reordered = true
    if (stable({ ...old, order_index: 0 }) !== stable({ ...r, order_index: 0 })) sectionsChanged++
  }
  for (const [id, r] of ni) {
    const old = pi.get(id)
    if (!old) continue
    if (old.order_index !== r.order_index) reordered = true
    if (stable({ ...old, order_index: 0 }) !== stable({ ...r, order_index: 0 })) itemsChanged++
  }
  return {
    pageChanged: stable(p.page) !== stable(next.page),
    sectionsAdded: [...ns.keys()].filter((id) => !ps.has(id)).length,
    sectionsRemoved: [...ps.keys()].filter((id) => !ns.has(id)).length,
    sectionsChanged,
    itemsAdded: [...ni.keys()].filter((id) => !pi.has(id)).length,
    itemsRemoved: [...pi.keys()].filter((id) => !ni.has(id)).length,
    itemsChanged,
    reordered,
  }
}

export function hasChanges(d: SnapshotDiff): boolean {
  return d.pageChanged || d.reordered || d.sectionsAdded + d.sectionsRemoved + d.sectionsChanged + d.itemsAdded + d.itemsRemoved + d.itemsChanged > 0
}

/** Resumen legible ("2 secciones editadas, 1 ítem nuevo, orden cambiado"). PURO. */
export function describeDiff(d: SnapshotDiff): string {
  const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`
  const parts: string[] = []
  if (d.pageChanged) parts.push('datos de la página')
  if (d.sectionsAdded) parts.push(n(d.sectionsAdded, 'sección nueva', 'secciones nuevas'))
  if (d.sectionsChanged) parts.push(n(d.sectionsChanged, 'sección editada', 'secciones editadas'))
  if (d.sectionsRemoved) parts.push(n(d.sectionsRemoved, 'sección eliminada', 'secciones eliminadas'))
  if (d.itemsAdded) parts.push(n(d.itemsAdded, 'ítem nuevo', 'ítems nuevos'))
  if (d.itemsChanged) parts.push(n(d.itemsChanged, 'ítem editado', 'ítems editados'))
  if (d.itemsRemoved) parts.push(n(d.itemsRemoved, 'ítem eliminado', 'ítems eliminados'))
  if (d.reordered) parts.push('orden cambiado')
  return parts.length ? parts.join(', ') : 'sin cambios'
}

// ── Datos ─────────────────────────────────────────────────────────────────────

/** Foto actual de una página (página + secciones + ítems). */
export async function snapshotPage(db: Db, pageKey: string): Promise<PageSnapshot> {
  const [{ data: page }, { data: sections }] = await Promise.all([
    t(db).from('pages').select('*').eq('key', pageKey).maybeSingle(),
    t(db).from('page_sections').select('*').eq('page_key', pageKey).order('order_index'),
  ])
  const ids = ((sections ?? []) as Row[]).map((s) => s.id)
  const { data: items } = ids.length
    ? await t(db).from('section_items').select('*').in('section_id', ids).order('order_index')
    : { data: [] }
  return { page: page ?? null, sections: (sections ?? []) as Row[], items: (items ?? []) as Row[] }
}

function toModel(r: Row): ContentRevision {
  return { id: r.id, pageKey: r.page_key, summary: r.summary ?? null, reason: r.reason, authorEmail: r.author_email ?? null, createdAt: r.created_at }
}

/**
 * Registra la foto actual de la página si cambió respecto de la última revisión.
 * Agrupa ediciones seguidas del mismo autor (2 min) en la misma revisión.
 * Devuelve la revisión creada/actualizada o `null` si no hubo cambios.
 */
export async function capturePageRevision(
  db: Db,
  tenantId: string,
  pageKey: string,
  opts: { author?: string | null; reason?: RevisionReason; now?: Date } = {},
): Promise<ContentRevision | null> {
  const reason = opts.reason ?? 'edit'
  const now = opts.now ?? new Date()
  const snap = await snapshotPage(db, pageKey)
  const { data: lastRows } = await t(db).from('content_revisions').select('*')
    .eq('page_key', pageKey).order('created_at', { ascending: false }).limit(2)
  const last = (lastRows ?? [])[0] as Row | undefined
  const diff = diffSnapshots((last?.snapshot as PageSnapshot) ?? null, snap)
  if (last && !hasChanges(diff) && reason === 'edit') return null

  const canCoalesce = last && reason === 'edit' && last.reason === 'edit'
    && (last.author_email ?? null) === (opts.author ?? null)
    && now.getTime() - new Date(last.updated_at ?? last.created_at).getTime() < COALESCE_MS
  if (canCoalesce) {
    // El resumen se recalcula contra la revisión anterior a la que se agrupa.
    const before = (lastRows ?? [])[1] as Row | undefined
    const summary = describeDiff(diffSnapshots((before?.snapshot as PageSnapshot) ?? null, snap))
    const { data } = await t(db).from('content_revisions')
      .update({ snapshot: snap, summary, updated_at: now.toISOString() }).eq('id', last.id).select('*').single()
    return data ? toModel(data) : null
  }

  const summary = reason === 'restore' ? 'versión restaurada' : last ? describeDiff(diff) : 'versión inicial'
  const { data, error } = await t(db).from('content_revisions').insert({
    tenant_id: tenantId, page_key: pageKey, snapshot: snap, summary, reason,
    author_email: opts.author ?? null, created_at: now.toISOString(), updated_at: now.toISOString(),
  }).select('*').single()
  if (error) throw error

  // Poda: conserva las últimas N revisiones de la página.
  const { data: old } = await t(db).from('content_revisions').select('id')
    .eq('page_key', pageKey).order('created_at', { ascending: false }).range(MAX_REVISIONS_PER_PAGE, MAX_REVISIONS_PER_PAGE + 200)
  const stale = ((old ?? []) as Row[]).map((r) => r.id)
  if (stale.length) await t(db).from('content_revisions').delete().in('id', stale)
  return toModel(data)
}

export async function listPageRevisions(db: Db, pageKey: string, limit = 50): Promise<ContentRevision[]> {
  const { data } = await t(db).from('content_revisions').select('id, page_key, summary, reason, author_email, created_at')
    .eq('page_key', pageKey).order('created_at', { ascending: false }).limit(limit)
  return ((data ?? []) as Row[]).map(toModel)
}

/** Páginas que tienen historial (para el selector). */
export async function listPagesWithRevisions(db: Db): Promise<string[]> {
  const { data } = await t(db).from('content_revisions').select('page_key').limit(5000)
  return [...new Set(((data ?? []) as Row[]).map((r) => r.page_key as string))].sort()
}

export async function getPageRevision(db: Db, id: number): Promise<(ContentRevision & { snapshot: PageSnapshot }) | null> {
  const { data } = await t(db).from('content_revisions').select('*').eq('id', id).maybeSingle()
  return data ? { ...toModel(data), snapshot: data.snapshot as PageSnapshot } : null
}

/**
 * Restaura una página a una revisión. Antes guarda la foto actual
 * (`before_restore`) y después registra la restauración (`restore`).
 * Los ids de secciones/ítems se conservan (secuencias SERIAL: no se reutilizan).
 */
export async function restorePageRevision(db: Db, tenantId: string, revisionId: number, author?: string | null): Promise<{ ok: boolean; error?: string }> {
  const rev = await getPageRevision(db, revisionId)
  if (!rev) return { ok: false, error: 'Revisión no encontrada' }
  const { page, sections, items } = rev.snapshot
  if (!page) return { ok: false, error: 'La revisión no tiene datos de la página' }

  await capturePageRevision(db, tenantId, rev.pageKey, { author, reason: 'before_restore' })
  const current = await snapshotPage(db, rev.pageKey)
  const keepSections = new Set(sections.map((s) => s.id))
  const keepItems = new Set(items.map((i) => i.id))
  const fail = (op: string, e: { message: string } | null) => { if (e) throw new Error(`${op}: ${e.message}`) }

  try {
    const strip = (r: Row) => ({ ...r, tenant_id: tenantId, updated_at: new Date().toISOString() })
    fail('página', (await t(db).from('pages').upsert(strip(page), { onConflict: 'tenant_id,key' })).error)
    const dropItems = current.items.filter((i) => !keepItems.has(i.id)).map((i) => i.id)
    if (dropItems.length) fail('ítems', (await t(db).from('section_items').delete().in('id', dropItems)).error)
    const dropSections = current.sections.filter((s) => !keepSections.has(s.id)).map((s) => s.id)
    if (dropSections.length) fail('secciones', (await t(db).from('page_sections').delete().in('id', dropSections)).error)
    if (sections.length) fail('secciones', (await t(db).from('page_sections').upsert(sections.map(strip), { onConflict: 'id' })).error)
    if (items.length) fail('ítems', (await t(db).from('section_items').upsert(items.map(strip), { onConflict: 'id' })).error)
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
  await capturePageRevision(db, tenantId, rev.pageKey, { author, reason: 'restore' })
  return { ok: true }
}

/** page_key de una sección (para registrar la revisión tras editarla). */
export async function pageKeyOfSection(db: Db, sectionId: number): Promise<string | null> {
  const { data } = await t(db).from('page_sections').select('page_key').eq('id', sectionId).maybeSingle()
  return (data?.page_key as string | undefined) ?? null
}

/** page_key del ítem (vía su sección). */
export async function pageKeyOfItem(db: Db, itemId: number): Promise<string | null> {
  const { data } = await t(db).from('section_items').select('section_id').eq('id', itemId).maybeSingle()
  return data?.section_id ? pageKeyOfSection(db, data.section_id as number) : null
}
