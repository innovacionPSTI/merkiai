import { parseSitePackage, planSiteImport, SitePackageError, SITE_PACKAGE_VERSION, IMPORTABLE_STORE_CONFIG_FIELDS } from '../site-package'

const pkg = (over: Record<string, unknown> = {}) => ({
  kind: 'merkiai.site', schema_version: 1, exported_at: '2026-12-01T00:00:00Z',
  theme: { kind: 'merkiai.template', schema_version: 1, theme: {} },
  store_config: { store_name: 'Tienda', resend_api_key: 'secreto', maintenance_mode: true },
  nav: [{ label: 'Inicio', href: '/', order_index: 0, children: [{ label: 'Blog', href: '/blog', children: [{ label: 'x' }] }] }, { href: '/sin-label' }],
  pages: [
    { kind: 'merkiai.page', schema_version: 1, page: { key: 'home', slug: 'inicio', label: 'Inicio' }, sections: [] },
    { kind: 'merkiai.page', schema_version: 1, page: { key: 'nosotros', slug: 'nosotros', label: 'Nosotros' }, sections: [] },
    { kind: 'merkiai.page', schema_version: 1, page: { key: 'nueva', slug: 'ocupado', label: 'Nueva' }, sections: [] },
  ],
  collections: [{ kind: 'merkiai.collection', definition: { key: 'noticias', label: 'Noticia' } }, { kind: 'merkiai.collection', definition: { key: 'eventos', label: 'Evento' } }],
  saved_blocks: [{ label: 'Hero', section_type: 'hero', payload: {} }, { label: 7 }],
  ...over,
})

describe('HU-123 v2 · paquete de sitio', () => {
  it('valida tipo y versión (acepta anteriores, rechaza más nuevas)', () => {
    expect(() => parseSitePackage(null)).toThrow(SitePackageError)
    expect(() => parseSitePackage({ kind: 'otra' })).toThrow('no es un respaldo de sitio de Merkiai')
    expect(() => parseSitePackage(pkg({ schema_version: SITE_PACKAGE_VERSION + 1 }))).toThrow('versión más nueva')
    expect(() => parseSitePackage(pkg({ schema_version: undefined }))).toThrow('versión')
  })
  it('normaliza: config sin secretos, menú de dos niveles, bloques válidos', () => {
    const p = parseSitePackage(pkg())
    expect(p.storeConfig).toEqual({ store_name: 'Tienda', maintenance_mode: true })
    expect(p.nav).toHaveLength(1)
    expect(p.nav[0].children[0]).toEqual({ label: 'Blog', href: '/blog', page_key: null, order_index: 0 })
    expect(p.savedBlocks).toHaveLength(1)
    expect(IMPORTABLE_STORE_CONFIG_FIELDS).not.toContain('maintenance_mode')
    expect(IMPORTABLE_STORE_CONFIG_FIELDS).not.toContain('resend_from_email')
  })
  it('plan con colisiones: omitir vs actualizar; slug ocupado nunca se pisa', () => {
    const p = parseSitePackage(pkg())
    const existing = { pageKeys: new Set(['home']), pageSlugs: new Set(['inicio', 'ocupado']), collectionKeys: new Set(['noticias']), savedBlockLabels: new Set<string>(), navCount: 0 }
    const skip = planSiteImport(p, existing)
    expect(skip.pages.map((x) => x.action)).toEqual(['skip', 'create', 'skip'])
    expect(skip.collections.map((x) => x.action)).toEqual(['skip', 'create'])
    expect(skip.savedBlocks[0].action).toBe('create')
    expect(skip.nav).toBe('create')
    expect(skip.theme).toBe('skip')
    expect(skip.storeConfig).toBe('skip')
    const upd = planSiteImport(p, { ...existing, navCount: 3 }, { strategy: 'update', theme: true, storeConfig: true })
    expect(upd.pages.map((x) => x.action)).toEqual(['update', 'create', 'skip'])
    expect(upd.nav).toBe('skip')
    expect(upd.theme).toBe('create')
    expect(upd.storeConfig).toBe('update')
  })
})
