import { GROUP_HOME, visibleLinks } from '../group-home'

describe('HU-528 · accesos del inicio de grupo', () => {
  it('filtra por sección y por plan', () => {
    const links = visibleLinks(GROUP_HOME.ventas, (s) => s === 'pedidos', (k) => k === 'pos')
    expect(links.map((l) => l.href)).toEqual(['/pedidos', '/pos', '/reportes'])
  })
  it('cada grupo tiene accesos y secciones', () => {
    for (const g of Object.values(GROUP_HOME)) { expect(g.links.length).toBeGreaterThan(0); expect(g.sections.length).toBeGreaterThan(0) }
  })
})
