import { canViewPage, normalizePageAccess, normalizeQuery, makeExcerpt, scoreResult, rankResults, recordText, searchSite, PORTAL_COLLECTION_TEMPLATES, getPortalTemplate } from '../portal'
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
    }
    const chain = (table: string) => {
      const c: Record<string, unknown> = {}
      for (const m of ['select', 'eq', 'or', 'ilike', 'limit']) c[m] = () => c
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
