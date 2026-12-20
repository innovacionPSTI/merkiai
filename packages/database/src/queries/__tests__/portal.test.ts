import { canViewPage, normalizePageAccess, parseEmailList, detectPrivateFileType, safeFileName, normalizeQuery, makeExcerpt, scoreResult, rankResults, recordText, searchSite, PORTAL_COLLECTION_TEMPLATES, getPortalTemplate } from '../portal'
import { normalizeFields } from '../collections'

describe('acceso por página (HU-343)', () => {
  it('pública siempre; con sesión exige login; miembros exige membresía activa', () => {
    expect(canViewPage('public', { signedIn: false, activeMember: false })).toEqual({ ok: true })
    expect(canViewPage('authenticated', { signedIn: false, activeMember: false })).toEqual({ ok: false, reason: 'login' })
    expect(canViewPage('authenticated', { signedIn: true, activeMember: false })).toEqual({ ok: true })
    expect(canViewPage('members', { signedIn: true, activeMember: false })).toEqual({ ok: false, reason: 'membership' })
    expect(canViewPage('members', { signedIn: false, activeMember: false })).toEqual({ ok: false, reason: 'login' })
    expect(canViewPage('members', { signedIn: true, activeMember: true })).toEqual({ ok: true })
  })
  it('valor desconocido o ausente = pública (sin la migración nada cambia)', () => {
    expect(normalizePageAccess(undefined)).toBe('public')
    expect(normalizePageAccess('raro')).toBe('public')
  })
})

describe('buscador (HU-342)', () => {
  it('normaliza la consulta y neutraliza comodines y filtros', () => {
    expect(normalizeQuery('  café%_ ,(x)  ')).toBe('café x')
    expect(normalizeQuery('a'.repeat(200))).toHaveLength(80)
  })
  it('extracto en texto plano alrededor de la coincidencia', () => {
    const long = `${'intro '.repeat(40)}<b>Matrícula</b> abierta para el diplomado ${'cierre '.repeat(40)}`
    const ex = makeExcerpt(long, 'matricula')!
    expect(ex).toContain('Matrícula abierta')
    expect(ex.startsWith('…')).toBe(true)
    expect(makeExcerpt(null, 'x')).toBeNull()
  })
  it('el título pesa más que el cuerpo; ordena y deduplica por URL', () => {
    expect(scoreResult('Becas', null, 'becas')).toBeGreaterThan(scoreResult('Convocatorias', 'incluye becas', 'becas'))
    const r = rankResults([
      { kind: 'post', title: 'B', url: '/b', excerpt: null, score: 1 },
      { kind: 'page', title: 'A', url: '/a', excerpt: null, score: 9 },
      { kind: 'page', title: 'A2', url: '/a', excerpt: null, score: 5 },
    ])
    expect(r.map((x) => x.url)).toEqual(['/a', '/b'])
  })
  it('texto de registro sin URLs', () => {
    expect(recordText({ a: 'Hola', b: 'https://x.co/img.png', c: 3 })).toBe('Hola')
  })
  it('excluye páginas privadas y regiones; arma URLs por tipo', async () => {
    const data: Record<string, unknown[]> = {
      pages: [
        { slug: 'becas', label: 'Becas', enabled: true, access: 'public' },
        { slug: 'intranet', label: 'Becas internas', enabled: true, access: 'members' },
        { slug: 'region_header', label: 'Becas', page_type: 'region' },
      ],
      blog_posts: [{ title: 'Becas 2027', slug: 'becas-2027', excerpt: 'Convocatoria' }],
      collection_items: [{ collection_key: 'noticias', slug: 'nuevas-becas', title: 'Nuevas becas', data: { resumen: 'Abiertas' } }],
      products: [],
      page_sections: [
        { id: 1, page_key: 'becas', title: 'Requisitos', body: 'Las becas cubren el 50%', settings: {}, enabled: true },
        { id: 2, page_key: 'becas', title: 'Solo miembros', body: 'becas internas', settings: { style_visibility: 'members' }, enabled: true },
      ],
      section_items: [],
    }
    const chain = (table: string) => {
      const c: Record<string, unknown> = {}
      for (const m of ['select', 'eq', 'or', 'ilike', 'limit', 'in']) c[m] = () => c
      ;(c as { then: unknown }).then = (res: (v: unknown) => void) => res({ data: data[table] ?? [] })
      return c
    }
    const db = { from: chain } as never
    const r = await searchSite(db, 'becas')
    const urls = r.map((x) => x.url)
    expect(urls).toEqual(expect.arrayContaining(['/becas', '/blog/becas-2027', '/noticias/nuevas-becas']))
    expect(urls).not.toContain('/intranet')
    expect(urls).not.toContain('/region_header')
    expect(await searchSite(db, 'a')).toEqual([])
    // la coincidencia en bloques no duplica la página y nunca muestra texto de bloques solo-miembros
    expect(urls.filter((u) => u === '/becas')).toHaveLength(1)
    expect(r.map((x) => x.excerpt ?? '').join(' ')).not.toContain('internas')
  })
  it('usa el texto completo (e17/128) cuando existe y cae a ILIKE si falla', async () => {
    const tables: string[] = []
    const chain = (table: string) => {
      tables.push(table)
      const c: Record<string, unknown> = {}
      for (const m of ['select', 'eq', 'or', 'ilike', 'limit', 'in']) c[m] = () => c
      ;(c as { then: unknown }).then = (res: (v: unknown) => void) => res({ data: [] })
      return c
    }
    const rows = [
      { kind: 'post', title: 'Canción del café', slug: 'cancion', collection_key: null, excerpt: 'Una canción', rank: 0.5 },
      { kind: 'record', title: 'Cafetal', slug: 'cafetal', collection_key: 'fincas', excerpt: null, rank: 0.2 },
      { kind: 'product', title: 'Cafetera', slug: 'cafetera', collection_key: null, excerpt: 'Acero', rank: 0.1 },
    ]
    const ok = { from: chain, rpc: async (fn: string, args: { p_q: string }) => (fn === 'search_fulltext' && args.p_q === 'cafe' ? { data: rows, error: null } : { data: null, error: { message: 'x' } }) } as never
    const r = await searchSite(ok, 'cafe')
    expect(r.map((x) => x.url)).toEqual(expect.arrayContaining(['/blog/cancion', '/fincas/cafetal', '/shop/cafetera']))
    expect(tables).not.toContain('blog_posts')
    expect(tables).not.toContain('products')
    expect((await searchSite(ok, 'cafe', { includeProducts: false })).map((x) => x.url)).not.toContain('/shop/cafetera')
    tables.length = 0
    const broken = { from: chain, rpc: async () => ({ data: null, error: { message: 'function search_fulltext does not exist' } }) } as never
    await searchSite(broken, 'cafe')
    expect(tables).toEqual(expect.arrayContaining(['blog_posts', 'collection_items', 'products']))
  })
})

describe('plantillas de portal (HU-340)', () => {
  it('cada plantilla tiene campos válidos para el motor de colecciones', () => {
    for (const tpl of PORTAL_COLLECTION_TEMPLATES) {
      expect(normalizeFields(tpl.fields)).toHaveLength(tpl.fields.length)
      expect(tpl.fields.some((f) => f.required)).toBe(true)
    }
    expect(getPortalTemplate('eventos')?.label_plural).toBe('Eventos')
    expect(getPortalTemplate('x')).toBeNull()
  })
})

import { applyDateWindow } from '../collections'
import { sectionVisibility, blockVisibleFor } from '../../blocks/section-style'

describe('visibilidad por bloque (HU-376)', () => {
  it('lee la visibilidad y decide por visitante', () => {
    expect(sectionVisibility({})).toBe('all')
    expect(sectionVisibility({ style_visibility: 'raro' })).toBe('all')
    const guest = { signedIn: false, activeMember: false }, user = { signedIn: true, activeMember: false }, member = { signedIn: true, activeMember: true }
    expect(blockVisibleFor('guests', guest)).toBe(true)
    expect(blockVisibleFor('guests', user)).toBe(false)
    expect(blockVisibleFor('authenticated', guest)).toBe(false)
    expect(blockVisibleFor('members', user)).toBe(false)
    expect(blockVisibleFor('members', member)).toBe(true)
  })
})

describe('listado por fecha (HU-377)', () => {
  const it_ = (slug: string, fecha?: string) => ({ id: 1, tenant_id: 't', collection_key: 'eventos', slug, title: slug, status: 'published', data: fecha ? { fecha } : {}, order_index: 0, published_at: null, created_at: '', updated_at: '' })
  it('solo próximos y ordenados por fecha; sin fecha queda fuera', () => {
    const items = [it_('pasado', '2026-01-10'), it_('lejano', '2027-05-01'), it_('cerca', '2026-12-05'), it_('sinfecha')]
    const r = applyDateWindow(items, { dateField: 'fecha', onlyUpcoming: true, order: 'asc', now: new Date('2026-12-01T00:00:00Z') })
    expect(r.map((x) => x.slug)).toEqual(['cerca', 'lejano'])
    expect(applyDateWindow(items, { dateField: 'fecha', order: 'desc' })[0].slug).toBe('lejano')
    expect(applyDateWindow(items, {})).toBe(items)
  })
})

describe('HU-343 · grupos y archivos privados', () => {
  it('páginas por grupo: con sesión y en al menos uno de los grupos; sin grupos, nadie', () => {
    expect(canViewPage('groups', { signedIn: false, activeMember: false, groupIds: [1] }, [1])).toEqual({ ok: false, reason: 'login' })
    expect(canViewPage('groups', { signedIn: true, activeMember: false, groupIds: [2] }, [1, 3])).toEqual({ ok: false, reason: 'group' })
    expect(canViewPage('groups', { signedIn: true, activeMember: false, groupIds: [3] }, [1, 3])).toEqual({ ok: true })
    expect(canViewPage('groups', { signedIn: true, activeMember: false, groupIds: [1] }, null)).toEqual({ ok: false, reason: 'group' })
    expect(normalizePageAccess('groups')).toBe('groups')
  })
  it('lista de correos: normaliza, quita repetidos y separa inválidos', () => {
    expect(parseEmailList('Ana@X.co, ana@x.co\nluis@y.org; malo')).toEqual({ emails: ['ana@x.co', 'luis@y.org'], invalid: ['malo'] })
  })
  it('tipo real por bytes y nombre seguro', () => {
    const enc = (s: string) => new Uint8Array([...s].map((c) => c.charCodeAt(0)))
    expect(detectPrivateFileType(enc('%PDF-1.7'), 'x.pdf')).toBe('application/pdf')
    expect(detectPrivateFileType(new Uint8Array([0x50, 0x4b, 3, 4, 0]), 'acta.docx')).toMatch(/wordprocessingml/)
    expect(detectPrivateFileType(new Uint8Array([0x50, 0x4b, 3, 4, 0]), 'virus.exe')).toBeNull()
    expect(detectPrivateFileType(enc('<html>'), 'x.html')).toBeNull()
    expect(detectPrivateFileType(enc('a,b\n1,2'), 'datos.csv')).toBe('text/csv')
    expect(safeFileName('../../Acta Consejo Nº 3 (final).pdf')).toBe('Acta-Consejo-No-3-final-.pdf')
  })
})
