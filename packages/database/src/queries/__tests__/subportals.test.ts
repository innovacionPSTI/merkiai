import { slugifySubportal, validateSubportalSlug, subportalForPath, normalizeSubportalStyle, canPublishDirectly, summarizePageViews } from '../subportals'

describe('HU-341 · sub-portales (puro)', () => {
  it('slug: normaliza y valida reservados, idiomas y choques', () => {
    expect(slugifySubportal('Facultad de Ingeniería ')).toBe('facultad-de-ingenieria')
    expect(validateSubportalSlug('ingenieria')).toBeNull()
    expect(validateSubportalSlug('shop')).toMatch(/reservada/)
    expect(validateSubportalSlug('en')).toMatch(/reservada/)
    expect(validateSubportalSlug('es-co')).toMatch(/reservada/)
    expect(validateSubportalSlug('Ing')).toMatch(/minúsculas/)
    expect(validateSubportalSlug('noticias', { collections: ['noticias'] })).toMatch(/colección/)
    expect(validateSubportalSlug('nosotros', { rootPages: ['nosotros'] })).toMatch(/página/)
  })
  it('ruta → sub-portal por el primer segmento', () => {
    const sps = [{ key: 'ingenieria', slug: 'ingenieria' }, { key: 'salud', slug: 'salud' }]
    expect(subportalForPath('/ingenieria/admisiones?x=1', sps)).toBe('ingenieria')
    expect(subportalForPath('/salud', sps)).toBe('salud')
    expect(subportalForPath('/nosotros', sps)).toBeNull()
    expect(subportalForPath('/', sps)).toBeNull()
  })
  it('tema parcial saneado y regla de publicación', () => {
    expect(normalizeSubportalStyle({ accent: '#1A2B3C', logo_url: 'javascript:alert(1)', x: 1 })).toEqual({ accent: '#1a2b3c' })
    expect(canPublishDirectly(null, null)).toBe(true)
    expect(canPublishDirectly(['ing'], { publish_mode: 'approval' })).toBe(false)
    expect(canPublishDirectly(['ing'], { publish_mode: 'direct' })).toBe(true)
  })
  it('visitas por sub-portal, páginas más vistas y serie diaria', () => {
    const r = summarizePageViews([
      { day: '2026-12-01', subportal_key: 'ing', path: '/ing', views: 3 },
      { day: '2026-12-02', subportal_key: 'ing', path: '/ing/admisiones', views: 5 },
      { day: '2026-12-02', subportal_key: '', path: '/', views: 2 },
    ])
    expect(r.map((x) => [x.key, x.views])).toEqual([['ing', 8], ['', 2]])
    expect(r[0].topPages[0]).toEqual({ path: '/ing/admisiones', views: 5 })
    expect(r[0].byDay).toEqual([{ day: '2026-12-01', views: 3 }, { day: '2026-12-02', views: 5 }])
  })
})
