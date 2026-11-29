import { normalizeVitalRoute, sanitizeVital, rateVital, percentile, summarizeVitals, budgetBreaches } from '../web-vitals'

describe('HU-155 · Core Web Vitals (puro)', () => {
  it('normaliza rutas: sin idioma, slugs, ids ni query', () => {
    expect(normalizeVitalRoute('/')).toBe('/')
    expect(normalizeVitalRoute('/es/producto/cafe-especial?utm=x')).toBe('/producto/[slug]')
    expect(normalizeVitalRoute('/en-US/blog/mi-post')).toBe('/blog/[slug]')
    expect(normalizeVitalRoute('/pedidos/12345')).toBe('/pedidos/[id]')
    expect(normalizeVitalRoute('/cuenta/direcciones/9')).toBe('/cuenta')
    expect(normalizeVitalRoute('/tienda')).toBe('/tienda')
    expect(normalizeVitalRoute('/x/550e8400-e29b-41d4-a716-446655440000')).toBe('/x/[id]')
  })

  it('clasifica contra los umbrales de Google', () => {
    expect(rateVital('LCP', 2400)).toBe('good')
    expect(rateVital('LCP', 3000)).toBe('needs-improvement')
    expect(rateVital('INP', 600)).toBe('poor')
    expect(rateVital('CLS', 0.1)).toBe('good')
  })

  it('descarta muestras inválidas o absurdas', () => {
    expect(sanitizeVital({ name: 'LCP', value: 1200, route: '/es/producto/a', device: 'mobile' }))
      .toEqual({ route: '/producto/[slug]', metric: 'LCP', value: 1200, rating: 'good', device: 'mobile' })
    expect(sanitizeVital({ name: 'FID', value: 10, route: '/' })).toBeNull()
    expect(sanitizeVital({ name: 'CLS', value: 99, route: '/' })).toBeNull()
    expect(sanitizeVital({ name: 'INP', value: -1, route: '/' })).toBeNull()
  })

  it('p75 interpolado', () => {
    expect(percentile([1, 2, 3, 4], 0.75)).toBeCloseTo(3.25)
    expect(percentile([], 0.75)).toBe(0)
  })

  it('resume por ruta, prioriza las peores y detecta el presupuesto roto', () => {
    const rows = [
      ...Array.from({ length: 6 }, () => ({ route: '/', metric: 'LCP' as const, value: 1500 })),
      ...Array.from({ length: 6 }, () => ({ route: '/producto/[slug]', metric: 'LCP' as const, value: 5200 })),
      ...Array.from({ length: 2 }, () => ({ route: '/blog/[slug]', metric: 'INP' as const, value: 900 })),
    ]
    const s = summarizeVitals(rows)
    expect(s.map((r) => [r.route, r.worst])).toEqual([['/producto/[slug]', 'poor'], ['/', 'good'], ['/blog/[slug]', 'insufficient']])
    expect(s[0].metrics.LCP).toEqual({ p75: 5200, rating: 'poor', count: 6 })
    expect(budgetBreaches(s).map((r) => r.route)).toEqual(['/producto/[slug]'])
  })
})
