/**
 * HU-123 v1 · Export de sitio (backup/migración).
 *
 * Empaqueta TODO el sitio de un tenant en un JSON versionado: el **Tema**
 * (paquete de HU-129), la **configuración NO sensible** de la tienda, el **nav**
 * y **todas las páginas** (paquetes de HU-255). Sirve para respaldar o clonar.
 *
 * Seguridad: la config se filtra con un **allowlist** (nunca secretos como
 * `resend_api_key`; las credenciales de pago viven en otra tabla y no se tocan).
 *
 * v2 · `importSite` restaura o clona un paquete (de esta versión o anteriores) con
 * estrategia de colisión por clave: omitir lo que ya existe o actualizarlo.
 */
import type { Db } from '../client'
import { buildTemplatePackage, importTemplatePackage, type TemplatePackage } from './template-package'
import { exportPage, parsePagePackage, writePageSections, importPagePackage, type PagePackage } from './page-package'
import { buildCollectionPackage, importCollectionPackage, type CollectionPackage } from './collection-package'
import { getPages, getPageSections, deletePageSection, updatePage } from './content'
import { listCollections, listCollectionItems } from './collections'
import { listSavedBlocks } from './saved-blocks'
import { getNavTree, getAllNavItems, createNavItem } from './nav'
import { updateStoreConfig } from './store-config'
import type { Theme } from './themes'

export const SITE_PACKAGE_VERSION = 1
export const SITE_PACKAGE_KIND = 'merkiai.site' as const

/** Campos de `store_config` que SÍ se exportan (allowlist — sin secretos). */
export const SAFE_STORE_CONFIG_FIELDS = [
  'store_name', 'store_description', 'seo_keywords', 'store_email',
  'logo_url', 'favicon_url', 'template', 'inventory_model',
  'whatsapp_number', 'order_prefix',
  'terms_content', 'privacy_content',
  'instagram_url', 'instagram_enabled', 'facebook_url', 'facebook_enabled',
  'tiktok_url', 'tiktok_enabled',
  'maintenance_mode', 'analytics_enabled', 'trust_badges',
  'footer_show_store', 'footer_show_blog', 'footer_show_legal',
  'nav_show_cart', 'nav_show_auth',
  'email_provider', 'resend_from_email',
] as const

/** Filtra la config a los campos seguros (defensa ante secretos/columnas futuras). */
export function safeStoreConfig(config: unknown): Record<string, unknown> {
  const c = (config && typeof config === 'object') ? config as Record<string, unknown> : {}
  const out: Record<string, unknown> = {}
  for (const k of SAFE_STORE_CONFIG_FIELDS) if (k in c) out[k] = c[k]
  return out
}

export interface SitePackage {
  kind: typeof SITE_PACKAGE_KIND
  schema_version: number
  exported_at: string
  theme: TemplatePackage | null
  store_config: Record<string, unknown>
  nav: unknown
  pages: PagePackage[]
  /** HU-353 AC-5 · definiciones de colección (con registros de ejemplo opcionales). */
  collections: CollectionPackage[]
  /** HU-358 AC-3 · bloques guardados del tenant (label + section_type + payload). */
  saved_blocks: { label: string; section_type: string; payload: unknown }[]
}

export interface BuildSiteInput {
  theme: Theme | null
  storeConfig: unknown
  nav: unknown
  pages: PagePackage[]
  collections?: CollectionPackage[]
  savedBlocks?: { label: string; section_type: string; payload: unknown }[]
}

/** Arma el paquete de sitio (pura). */
export function buildSitePackage(input: BuildSiteInput): SitePackage {
  return {
    kind: SITE_PACKAGE_KIND,
    schema_version: SITE_PACKAGE_VERSION,
    exported_at: new Date().toISOString(),
    theme: input.theme ? buildTemplatePackage(input.theme) : null,
    store_config: safeStoreConfig(input.storeConfig),
    nav: input.nav ?? [],
    pages: input.pages,
    collections: input.collections ?? [],
    saved_blocks: input.savedBlocks ?? [],
  }
}

/** Reúne todo el sitio del tenant y arma el backup (HU-123 v1 + HU-353 colecciones). */
export async function exportSite(db: Db, tenantId: string, opts: { includeCollectionRecords?: boolean } = {}): Promise<SitePackage> {
  const [{ data: themeRow }, { data: configRow }, nav, pages, collections, savedBlocks] = await Promise.all([
    db.from('themes').select('*').eq('is_active', true).maybeSingle(),
    db.from('store_config').select('*').eq('tenant_id', tenantId).maybeSingle(),
    getNavTree(db).catch(() => []),
    getPages(db).catch(() => []),
    listCollections(db).catch(() => []),
    listSavedBlocks(db).catch(() => []),
  ])
  const pagePackages = await Promise.all(pages.map((p) => exportPage(p.key, db)))
  const collectionPackages = await Promise.all(collections.map(async (c) => {
    const records = opts.includeCollectionRecords
      ? await listCollectionItems(db, { collectionKey: c.key }).catch(() => [])
      : undefined
    return buildCollectionPackage(c, records)
  }))
  return buildSitePackage({
    theme: (themeRow as unknown as Theme) ?? null,
    storeConfig: configRow,
    nav,
    pages: pagePackages,
    collections: collectionPackages,
    savedBlocks: savedBlocks.map((b) => ({ label: b.label, section_type: b.section_type, payload: b.payload })),
  })
}

// ─── HU-123 v2 · importación de sitio ────────────────────────────────────────

export class SitePackageError extends Error {}

/** Config que se aplica al restaurar: la segura, menos lo que no debe viajar entre tiendas. */
export const IMPORTABLE_STORE_CONFIG_FIELDS = SAFE_STORE_CONFIG_FIELDS.filter(
  (k) => !['email_provider', 'resend_from_email', 'maintenance_mode'].includes(k),
)

export interface ParsedSitePackage {
  schemaVersion: number
  exportedAt: string | null
  theme: unknown | null
  storeConfig: Record<string, unknown>
  nav: Array<{ label: string; href: string | null; page_key: string | null; order_index: number; children: Array<{ label: string; href: string | null; page_key: string | null; order_index: number }> }>
  pages: unknown[]
  collections: unknown[]
  savedBlocks: { label: string; section_type: string; payload: unknown }[]
}

const navItem = (raw: unknown, i: number) => {
  const r = (raw && typeof raw === 'object') ? raw as Record<string, unknown> : {}
  return {
    label: typeof r.label === 'string' ? r.label : '',
    href: typeof r.href === 'string' ? r.href : null,
    page_key: typeof r.page_key === 'string' ? r.page_key : null,
    order_index: typeof r.order_index === 'number' ? r.order_index : i,
    children: Array.isArray(r.children) ? r.children : [],
  }
}

/** Valida y normaliza un paquete de sitio (tolerante a versiones anteriores). PURA. */
export function parseSitePackage(raw: unknown): ParsedSitePackage {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SitePackageError('El archivo no es un respaldo de sitio.')
  // HU-133 · un respaldo completo (`merkiai.backup`) trae el sitio en `site`.
  const outer = raw as Record<string, unknown>
  const pkg = (outer.kind === 'merkiai.backup' && outer.site && typeof outer.site === 'object' ? outer.site : outer) as Record<string, unknown>
  if (pkg.kind !== SITE_PACKAGE_KIND) throw new SitePackageError('El archivo no es un respaldo de sitio de Merkiai.')
  const version = Number(pkg.schema_version)
  if (!Number.isFinite(version) || version < 1) throw new SitePackageError('El respaldo no indica su versión.')
  if (version > SITE_PACKAGE_VERSION) throw new SitePackageError(`El respaldo es de una versión más nueva (v${version}); actualiza Merkiai para restaurarlo.`)
  const arr = (v: unknown) => (Array.isArray(v) ? v : [])
  return {
    schemaVersion: version,
    exportedAt: typeof pkg.exported_at === 'string' ? pkg.exported_at : null,
    theme: pkg.theme && typeof pkg.theme === 'object' ? pkg.theme : null,
    storeConfig: safeStoreConfig(pkg.store_config),
    nav: arr(pkg.nav).map((n, i) => {
      const top = navItem(n, i)
      return { ...top, children: top.children.map((c, j) => { const { children: _c, ...rest } = navItem(c, j); return rest }) }
    }).filter((n) => n.label),
    pages: arr(pkg.pages),
    collections: arr(pkg.collections),
    savedBlocks: arr(pkg.saved_blocks).filter((b): b is { label: string; section_type: string; payload: unknown } =>
      !!b && typeof b === 'object' && typeof (b as { label?: unknown }).label === 'string' && typeof (b as { section_type?: unknown }).section_type === 'string'),
  }
}

export type CollisionStrategy = 'skip' | 'update'
export type ImportAction = 'create' | 'update' | 'skip'

export interface SiteImportPlan {
  pages: { key: string; slug: string; label: string; action: ImportAction }[]
  collections: { key: string; action: ImportAction }[]
  savedBlocks: { label: string; action: ImportAction }[]
  nav: ImportAction
  theme: ImportAction
  storeConfig: ImportAction
}

export interface ExistingSite {
  pageKeys: Set<string>
  pageSlugs: Set<string>
  collectionKeys: Set<string>
  savedBlockLabels: Set<string>
  navCount: number
}

export interface SiteImportOptions {
  strategy?: CollisionStrategy
  /** Crea la plantilla del respaldo como tema inactivo (no cambia el activo). */
  theme?: boolean
  /** Aplica la configuración NO sensible del respaldo. */
  storeConfig?: boolean
}

/**
 * Qué haría la importación con cada pieza (previsualización). PURA.
 * Páginas: por `key`; si el `slug` ya lo usa OTRA página, se omite (no se pisa).
 * El menú solo se restaura si la tienda no tiene menú (no mezcla dos menús).
 */
export function planSiteImport(pkg: ParsedSitePackage, existing: ExistingSite, opts: SiteImportOptions = {}): SiteImportPlan {
  const strategy = opts.strategy ?? 'skip'
  const pages = pkg.pages.map((raw) => {
    const page = ((raw as { page?: Record<string, unknown> })?.page ?? {}) as Record<string, unknown>
    const key = String(page.key ?? '')
    const slug = String(page.slug ?? '')
    const label = String(page.label ?? key)
    let action: ImportAction = 'create'
    if (!key || !slug) action = 'skip'
    else if (existing.pageKeys.has(key)) action = strategy === 'update' ? 'update' : 'skip'
    else if (existing.pageSlugs.has(slug)) action = 'skip'
    return { key, slug, label, action }
  })
  const collections = pkg.collections.map((raw) => {
    const key = String(((raw as { definition?: Record<string, unknown> })?.definition ?? {}).key ?? '')
    return { key, action: (!key || existing.collectionKeys.has(key) ? 'skip' : 'create') as ImportAction }
  })
  const savedBlocks = pkg.savedBlocks.map((b) => ({ label: b.label, action: (existing.savedBlockLabels.has(b.label) ? 'skip' : 'create') as ImportAction }))
  return {
    pages,
    collections,
    savedBlocks,
    nav: pkg.nav.length && existing.navCount === 0 ? 'create' : 'skip',
    theme: opts.theme && pkg.theme ? 'create' : 'skip',
    storeConfig: opts.storeConfig && Object.keys(pkg.storeConfig).length ? 'update' : 'skip',
  }
}

export interface SiteImportResult { plan: SiteImportPlan; applied: number; errors: string[] }

async function readExisting(db: Db): Promise<ExistingSite> {
  const [pages, collections, blocks, nav] = await Promise.all([
    getPages(db).catch(() => []),
    listCollections(db).catch(() => []),
    listSavedBlocks(db).catch(() => []),
    getAllNavItems(db).catch(() => []),
  ])
  return {
    pageKeys: new Set(pages.map((p) => p.key)),
    pageSlugs: new Set(pages.map((p) => p.slug).filter(Boolean) as string[]),
    collectionKeys: new Set(collections.map((c) => c.key)),
    savedBlockLabels: new Set(blocks.map((b) => b.label)),
    navCount: nav.length,
  }
}

/**
 * HU-123 v2 / HU-133 · Restaura (o clona) un respaldo de sitio en la tienda.
 * `dryRun` devuelve solo el plan. Cada pieza se aplica por separado y los
 * errores se informan sin detener el resto; las páginas NUEVAS entran como
 * borrador y una página ACTUALIZADA conserva su estado de publicación.
 */
export async function importSite(db: Db, tenantId: string, raw: unknown, opts: SiteImportOptions & { dryRun?: boolean } = {}): Promise<SiteImportResult> {
  const pkg = parseSitePackage(raw)
  const plan = planSiteImport(pkg, await readExisting(db), opts)
  const out: SiteImportResult = { plan, applied: 0, errors: [] }
  if (opts.dryRun) return out
  const run = async (what: string, fn: () => Promise<unknown>) => {
    try { await fn(); out.applied++ } catch (e) { out.errors.push(`${what}: ${e instanceof Error ? e.message : String(e)}`) }
  }

  for (const [i, c] of plan.collections.entries()) {
    if (c.action === 'create') await run(`colección ${c.key}`, () => importCollectionPackage(pkg.collections[i], db, { tenantId, includeRecords: true }))
  }
  for (const [i, p] of plan.pages.entries()) {
    if (p.action === 'create') {
      await run(`página ${p.key}`, () => importPagePackage(pkg.pages[i], db, { key: p.key, slug: p.slug, label: p.label }))
    } else if (p.action === 'update') {
      await run(`página ${p.key}`, async () => {
        const parsed = parsePagePackage(pkg.pages[i])
        const f = parsed.page
        await updatePage(p.key, {
          label: (f.label as string) || p.label,
          meta_title: (f.meta_title as string) ?? null,
          meta_description: (f.meta_description as string) ?? null,
          show_in_footer: f.show_in_footer === true,
          ...(f.style && typeof f.style === 'object' ? { style: f.style as Record<string, unknown> } : {}),
        } as Parameters<typeof updatePage>[1], db)
        const current = await getPageSections(p.key, false, db)
        for (const s of current) await deletePageSection(s.id, db)
        await writePageSections(p.key, parsed.sections, db)
      })
    }
  }
  for (const [i, b] of plan.savedBlocks.entries()) {
    if (b.action !== 'create') continue
    const blk = pkg.savedBlocks[i]
    await run(`bloque ${b.label}`, async () => {
      const { error } = await db.from('saved_blocks').insert({ tenant_id: tenantId, label: blk.label, section_type: blk.section_type, payload: blk.payload as never } as never)
      if (error) throw new Error(error.message)
    })
  }
  if (plan.nav === 'create') {
    await run('menú', async () => {
      for (const n of pkg.nav) {
        const parent = await createNavItem({ label: n.label, href: n.href, page_key: n.page_key, order_index: n.order_index, enabled: true }, db)
        for (const ch of n.children) await createNavItem({ label: ch.label, href: ch.href, page_key: ch.page_key, order_index: ch.order_index, enabled: true, parent_id: parent.id }, db)
      }
    })
  }
  if (plan.theme === 'create') await run('plantilla', () => importTemplatePackage(pkg.theme, db))
  if (plan.storeConfig === 'update') {
    const cfg: Record<string, unknown> = {}
    for (const k of IMPORTABLE_STORE_CONFIG_FIELDS) if (k in pkg.storeConfig) cfg[k] = pkg.storeConfig[k]
    if (Object.keys(cfg).length) await run('configuración', () => updateStoreConfig(cfg as Parameters<typeof updateStoreConfig>[0], db, tenantId))
  }
  return out
}
